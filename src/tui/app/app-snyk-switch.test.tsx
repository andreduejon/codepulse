/** Snyk on a repository shown again: the branches kept from its last visit are shown, never scanned. */
import { expect, spyOn, test } from "bun:test";
import { CliRenderer } from "@opentui/core";
import type { Branch } from "../../core/git/types";
import { snykProvider } from "../../core/snyk/definition";
import type { SnykAdapters } from "../../core/snyk/service";
import { deferred, makeCommit, makeSnykScan } from "../../testing/fixtures";
import { testRender } from "../../testing/render";
import { fixedTokens } from "../../testing/tokens";
import { settle, waitFor, waitForFrame } from "../../testing/wait";
import { defaultPorts } from "../context/ports";
import App from "./app";

const shop = "/repo/shop";
const web = "/repo/web";

test("switching back to a repository whose branch moved meanwhile scans its new tip, not the one shown before", async () => {
  const ports = defaultPorts();
  const [first, webTip, moved] = ["a", "b", "c"].map(char => char.repeat(40));
  const repo = { tip: first as string, subject: "viewing shop" };
  /** Git's branch read of the shop, held once it has moved. */
  const branchesRead = deferred();
  let reading = false;
  const scans: string[] = [];
  const snyk: SnykAdapters = {
    ...ports.providers.adapters(snykProvider),
    token: fixedTokens(),
    storedScans: async () => [],
    // Every tip's cached scan is a year old: stale.
    readCache: async (_path, sha) => makeSnykScan({ sha, scannedAt: "2025-01-01T00:00:00.000Z" }),
    scan: async options => {
      scans.push(options.sha);
      return makeSnykScan({ sha: options.sha, scannedAt: new Date().toISOString() });
    },
  };
  const providers = {
    ...ports.providers,
    adapters: (definition =>
      (definition as unknown) === snykProvider
        ? snyk
        : ports.providers.adapters(definition)) as typeof ports.providers.adapters,
  };
  const settings = {
    ...ports.settings,
    load: (path: string) => ({
      config: {
        providers: path === shop ? { snyk: { enabled: true, autoScanBranches: ["main"], rescanStale: true } } : {},
      },
      warnings: [],
    }),
    backfill: () => {},
    display: () => ({ group: "g" }),
    info: (path: string) => ({ ...ports.settings.info(path), hasRepoOverrides: true }),
    knownRepos: () => [shop, web].map(path => ({ path, group: "g" })),
  } as typeof ports.settings;
  const tipOf = (path: string) => (path === web ? webTip : repo.tip);
  const git = {
    ...ports.git,
    getLastFetchTime: async () => null,
    getCommits: async (path: string) => [
      makeCommit({ hash: tipOf(path), subject: path === web ? "viewing web" : repo.subject }),
    ],
    getCommitDetail: async () => null,
    getBranches: async (path: string): Promise<Branch[]> => {
      if (path === shop && repo.tip === moved) {
        reading = true;
        await branchesRead.promise;
      }
      return [{ isRemote: false, name: "main", isCurrent: true, lastCommitHash: tipOf(path) }];
    },
    getWorkingTreeStatus: async () => null,
    getRemoteUrl: async () => "",
    getStashList: async () => [],
    getTagDetails: async () => new Map(),
  } as typeof ports.git;
  const title = spyOn(CliRenderer.prototype, "setTerminalTitle").mockImplementation(() => {});
  const setup = await testRender(
    () => (
      <App
        {...ports}
        git={git}
        settings={settings}
        providers={providers}
        repoPath={shop}
        autoRefreshInterval={0}
        autoFetchInterval={0}
        startupMode={{ kind: "graph" }}
      />
    ),
    { width: 120, height: 30, kittyKeyboard: true, useMouse: true },
  );
  try {
    await waitForFrame(setup, "viewing shop");
    await waitFor(() => scans.length > 0);
    await settle(setup);
    expect(scans).toEqual([first]);
    setup.mockInput.pressKey("ARROW_RIGHT", { shift: true });
    await waitForFrame(setup, "viewing web");
    // `main` moves while the web app shows.
    Object.assign(repo, { tip: moved, subject: "new shop head" });
    setup.mockInput.pressKey("ARROW_LEFT", { shift: true });
    await waitFor(() => reading);
    await settle(setup);
    expect(scans).toEqual([first]);
    branchesRead.resolve();
    await waitForFrame(setup, "new shop head");
    await waitFor(() => scans.length > 1);
    await settle(setup);
    expect(scans).toEqual([first, moved]);
  } finally {
    branchesRead.resolve();
    await setup.dispose();
    title.mockRestore();
  }
});
