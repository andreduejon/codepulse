/** Snyk on a repository shown again, or reloaded: the branches it showed before Git read them again are never scanned. */
import { expect, spyOn, test } from "bun:test";
import { CliRenderer } from "@opentui/core";
import type { Branch } from "../../core/git/types";
import { snykProvider } from "../../core/snyk/definition";
import type { SnykAdapters } from "../../core/snyk/service";
import type { SnykScanResult } from "../../core/snyk/types";
import { deferred, makeCommit, makeSnykScan } from "../../testing/fixtures";
import { testRender } from "../../testing/render";
import { fixedTokens } from "../../testing/tokens";
import { settle, waitFor, waitForFrame } from "../../testing/wait";
import { defaultPorts } from "../context/ports";
import App from "./app";

const shop = "/repo/shop";
const web = "/repo/web";
const [first, webTip, moved, nextTip] = ["a", "b", "c", "d"].map(char => char.repeat(40)) as [
  string,
  string,
  string,
  string,
];
/** A year old: stale. */
const staleScan = (sha: string) => makeSnykScan({ sha, scannedAt: "2025-01-01T00:00:00.000Z" });

/**
 * The shop and web apps, Snyk scanning the shop's `autoScanBranches` (`main`, not `next`) while `snyk.enabled`, which
 * a Save writes. Git's branch read of the shop is held once its `main` has moved, until `branchesRead` resolves; with
 * `holdFirst`, the scan of `main`'s first tip until `firstScanned` resolves.
 */
async function launch(snyk: {
  enabled: boolean;
  readCache: (sha: string) => SnykScanResult | null;
  autoScanBranches?: string[];
  holdFirst?: boolean;
}) {
  const ports = defaultPorts();
  const repo = { tip: first, subject: "viewing shop" };
  const branchesRead = deferred();
  const firstScanned = deferred();
  const held = { reading: false };
  const scans: string[] = [];
  const adapters: SnykAdapters = {
    ...ports.providers.adapters(snykProvider),
    token: fixedTokens(),
    storedScans: async () => [],
    readCache: async (_path, sha) => snyk.readCache(sha),
    scan: async options => {
      scans.push(options.sha);
      if (snyk.holdFirst && options.sha === first) await firstScanned.promise;
      return makeSnykScan({ sha: options.sha, scannedAt: new Date().toISOString() });
    },
  };
  const providers = {
    ...ports.providers,
    adapters: (definition =>
      (definition as unknown) === snykProvider
        ? adapters
        : ports.providers.adapters(definition)) as typeof ports.providers.adapters,
  };
  const settings = {
    ...ports.settings,
    load: (path: string) => ({
      config: {
        providers:
          path === shop
            ? {
                snyk: {
                  enabled: snyk.enabled,
                  autoScanBranches: snyk.autoScanBranches ?? ["main"],
                  rescanStale: true,
                },
              }
            : {},
      },
      warnings: [],
    }),
    write: (next: { providers?: { snyk?: { enabled?: boolean } } }) => {
      snyk.enabled = next.providers?.snyk?.enabled ?? snyk.enabled;
      return true;
    },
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
        held.reading = true;
        await branchesRead.promise;
      }
      const main = { isRemote: false, name: "main", isCurrent: true, lastCommitHash: tipOf(path) };
      return path === shop
        ? [main, { isRemote: false, name: "next", isCurrent: false, lastCommitHash: nextTip }]
        : [main];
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
  return {
    setup,
    scans,
    branchesRead,
    firstScanned,
    reading: () => held.reading,
    /** `main` moves outside codepulse. */
    move: () => Object.assign(repo, { tip: moved, subject: "new shop head" }),
    dispose: async () => {
      branchesRead.resolve();
      firstScanned.resolve();
      await setup.dispose();
      title.mockRestore();
    },
  };
}

test("switching back to a repository whose branch moved meanwhile scans its new tip, not the one shown before", async () => {
  const app = await launch({ enabled: true, readCache: staleScan });
  const { setup, scans } = app;
  try {
    await waitForFrame(setup, "viewing shop");
    await waitFor(() => scans.length > 0);
    await settle(setup);
    expect(scans).toEqual([first]);
    setup.mockInput.pressKey("ARROW_RIGHT", { shift: true });
    await waitForFrame(setup, "viewing web");
    // `main` moves while the web app shows.
    app.move();
    setup.mockInput.pressKey("ARROW_LEFT", { shift: true });
    await waitFor(app.reading);
    await settle(setup);
    expect(scans).toEqual([first]);
    app.branchesRead.resolve();
    await waitForFrame(setup, "new shop head");
    await waitFor(() => scans.length > 1);
    await settle(setup);
    expect(scans).toEqual([first, moved]);
  } finally {
    await app.dispose();
  }
});

for (const [cached, readCache] of [
  ["no cached scan", () => null],
  ["a stale cached scan", staleScan],
] as const) {
  test(`Snyk turned on in the file and :reload scans the tip Git reads, not the one shown before (${cached})`, async () => {
    const snyk = { enabled: false, readCache };
    const app = await launch(snyk);
    const { setup, scans } = app;
    try {
      await waitForFrame(setup, "viewing shop");
      await settle(setup);
      // Outside codepulse: `main` moves, and Snyk is turned on in the settings file.
      app.move();
      snyk.enabled = true;
      setup.mockInput.pressKey(":");
      await setup.mockInput.typeText("reload");
      setup.mockInput.pressKey("RETURN");
      await waitFor(app.reading);
      await settle(setup);
      expect(scans).toEqual([]);
      app.branchesRead.resolve();
      await waitForFrame(setup, "new shop head");
      await waitFor(() => scans.length > 0);
      await settle(setup);
      expect(scans).toEqual([moved]);
    } finally {
      await app.dispose();
    }
  });

  test(`Snyk turned on in the setup scans the tip Git reads on its Save, not the one shown before (${cached})`, async () => {
    const app = await launch({ enabled: false, readCache });
    const { setup, scans } = app;
    try {
      await waitForFrame(setup, "viewing shop");
      await settle(setup);
      setup.mockInput.pressKey(":");
      await setup.mockInput.typeText("setup");
      setup.mockInput.pressKey("RETURN");
      await waitForFrame(setup, "codepulse shows the builds");
      for (let step = 0; step < 10 && !setup.captureCharFrame().includes("vulnerability scans"); step++) {
        setup.mockInput.pressTab();
        await settle(setup);
      }
      setup.mockInput.pressEnter();
      await waitForFrame(setup, "Rescan stale");
      // Outside codepulse, while the setup is open: `main` moves.
      app.move();
      for (let at = 0; at < 12; at++) setup.mockInput.pressArrow("right");
      await waitForFrame(setup, "Changes");
      setup.mockInput.pressEnter();
      await waitFor(app.reading);
      await settle(setup);
      expect(scans).toEqual([]);
      app.branchesRead.resolve();
      await waitForFrame(setup, "new shop head");
      await waitFor(() => scans.length > 0);
      await settle(setup);
      expect(scans).toEqual([moved]);
    } finally {
      await app.dispose();
    }
  });

  test(`:reload drops the queued scan of a branch taken out of the settings, and scans the tip Git reads (${cached})`, async () => {
    const snyk = { enabled: true, readCache, autoScanBranches: ["main", "next"], holdFirst: true };
    const app = await launch(snyk);
    const { setup, scans } = app;
    try {
      await waitForFrame(setup, "viewing shop");
      // `main`'s scan runs, `next`'s waits behind it.
      await waitFor(() => scans.length > 0);
      await settle(setup);
      expect(scans).toEqual([first]);
      // Outside codepulse: `next` is taken out of the settings, and `main` moves.
      snyk.autoScanBranches = ["main"];
      app.move();
      setup.mockInput.pressKey(":");
      await setup.mockInput.typeText("reload");
      setup.mockInput.pressKey("RETURN");
      await waitFor(app.reading);
      app.firstScanned.resolve();
      await settle(setup);
      expect(scans).toEqual([first]);
      app.branchesRead.resolve();
      await waitForFrame(setup, "new shop head");
      await waitFor(() => scans.length > 1);
      await settle(setup);
      expect(scans).toEqual([first, moved]);
    } finally {
      await app.dispose();
    }
  });
}
