import { expect, spyOn, test } from "bun:test";
import { createSignal } from "solid-js";
import { BANNER } from "../../core/banner";
import { mountApp } from "../../testing/app-harness";
import { withSetup } from "../../testing/ui-harness";
import { waitForFrame } from "../../testing/wait";
import * as snykHook from "../providers/snyk/use-snyk";

test("a Git error shows as a banner under its source and closes with its cross", async () => {
  await withSetup(
    await mountApp({
      repo: "/repo/banner",
      width: 110,
      onLoader: options => options.actions.setError(BANNER.git.unreachable),
    }),
    async a => {
      const y = a.lineIndex("Remote unreachable · Git");
      expect(y).toBeGreaterThanOrEqual(0);
      await a.click({ x: a.rows()[y].indexOf("✕"), y });
      expect(a.frame()).not.toContain("Remote unreachable");
    },
  );
});

test("Git view: a running Snyk scan shows in the footer, a failed one as an error banner that closes", async () => {
  const [error, setError] = createSignal<string | null>(null);
  await withSetup(
    await mountApp({
      repo: "/repo/banner",
      width: 110,
      extraSpies: () => [
        spyOn(snykHook, "useSnyk").mockImplementation(options => {
          options.state.providers.register({
            id: "snyk",
            displayName: "Snyk",
            isAvailable: () => true,
            activity: () => "scanning",
          });
          return {
            getCommitData: () => null,
            keptComplete: () => false,
            getSummary: () => null,
            isScanning: () => false,
            isReading: () => false,
            scanCommit: async () => null,
            readCachedScan: async () => {},
            firstParentOf: () => undefined,
            isAvailable: () => true,
            toolMissing: () => false,
            invalidate: () => {},
            rescanStale: () => {},
            backgroundError: error,
            dismissBackgroundError: () => setError(null),
          };
        }),
      ],
    }),
    async a => {
      await waitForFrame(a.setup, "Snyk scanning");
      expect(a.frame()).toContain("Snyk scanning");
      setError("Snyk could not resolve any project.\nrequirements.txt: Something went wrong getting dependencies");
      await a.flush();
      const y = a.lineIndex("Could not resolve any project · Snyk");
      expect(y).toBeGreaterThanOrEqual(0);
      expect(a.rows()[y + 1]).toContain("requirements.txt: Something went wrong getting dependencies");
      await a.click({ x: a.rows()[y].indexOf("✕"), y });
      expect(a.frame()).not.toContain("Could not resolve any project");
      expect(a.frame()).toContain("Snyk scanning");
    },
  );
});
