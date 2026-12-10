import { expect, mock, test } from "bun:test";
import { createSignal } from "solid-js";
import type { JenkinsFailedTest, JenkinsJob, JenkinsRun, JenkinsStage } from "../../../core/jenkins/types";
import { deferred, makeJenkinsJob, makeJenkinsRun, makeNavRef } from "../../../testing/fixtures";
import { testRender } from "../../../testing/render";
import { screenHelpers, withSetup } from "../../../testing/ui-harness";
import { settle } from "../../../testing/wait";
import { createThemeState, ThemeContext } from "../../context/theme";
import { JenkinsDetailTab } from "./detail-tab";

const SHA = "a".repeat(40);
const START = Date.parse("2026-11-10T10:00:00.000Z");
const at = (seconds: number) => new Date(START + seconds * 1000).toISOString();

const run = makeJenkinsRun({
  id: "main#41",
  name: "main",
  conclusion: "failure",
  headSha: SHA,
  runNumber: 41,
  startedAt: at(0),
  updatedAt: at(309),
  url: "https://jenkins.invalid/job/shop/job/main/41/",
  jobLabel: "shop",
  jobUrl: "https://jenkins.invalid/job/shop/job/main/",
});
const stage = (id: string, name: string, conclusion: string, from: number, seconds: number): JenkinsStage => ({
  id,
  name,
  status: "completed",
  conclusion,
  startedAt: at(from),
  completedAt: at(from + seconds),
});
const failedTest: JenkinsFailedTest = {
  className: "com.demo.shop.cart.CartTest",
  name: "roundsDiscountsToCents",
  details: "expected: <9.99> but was: <9.989999>",
  stackTrace: null,
};
const pipeline = makeJenkinsJob({
  id: "main#41",
  conclusion: "failure",
  startedAt: at(0),
  completedAt: at(309),
  steps: [
    stage("1", "Checkout", "success", 0, 4),
    stage("2", "Unit tests", "failure", 4, 210),
    stage("3", "Publish image", "skipped", 214, 0),
  ],
  tests: { passCount: 1204, failCount: 1, skipCount: 12, failed: [failedTest] },
});

async function renderJenkinsTab(jobs: JenkinsJob[] | (() => JenkinsJob[]), gate?: Promise<void>) {
  const [cursor, setCursor] = createSignal(0);
  const openBuild = mock((_run: JenkinsRun, _pipeline: JenkinsJob, _entry: number) => {});
  const openTest = mock((_run: JenkinsRun, _failed: JenkinsFailedTest[], _index: number) => {});
  const navRef = makeNavRef();
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <box width={60} flexDirection="column">
          <JenkinsDetailTab
            sha={SHA}
            getCommitData={() => ({ sha: SHA, runs: [run], resolved: true })}
            fetchJobsForRun={async () => {
              await gate;
              return { jobs: typeof jobs === "function" ? jobs() : jobs, error: null };
            }}
            fetchCommitData={async () => {}}
            navRef={navRef}
            detailCursorIndex={cursor}
            detailFocused={() => true}
            setDetailCursorAction={() => {}}
            setDetailCursorIndex={setCursor}
            onOpenBuild={openBuild}
            onOpenTestFailure={openTest}
          />
        </box>
      </ThemeContext.Provider>
    ),
    { width: 70, height: 20 },
  );
  const s = screenHelpers(setup);
  await settle(setup);
  const activate = async (label: string) => {
    const y = s.lineIndex(label);
    const index = navRef.itemRefs.findIndex(ref => ref?.screenY === y);
    expect(index).toBeGreaterThanOrEqual(0);
    setCursor(index);
    await settle(setup);
    navRef.activateCurrentItem();
    await settle(setup);
  };
  return { ...setup, ...s, activate, settle: () => settle(setup), openBuild, openTest };
}

test("build lists stages straight under it with marks only, keeps age stable during load, and activates stages/tests", async () => {
  const gate = deferred();
  await withSetup(await renderJenkinsTab([pipeline], gate.promise), async t => {
    const before = t.line("main #41");
    expect(t.frame()).toContain("fetching stages…");
    gate.resolve();
    await t.settle();
    expect(t.line("main #41")).toBe(before);
    expect(t.frame()).not.toContain("Pipeline");
    expect(t.frame()).not.toMatch(/\d+ stages?|\b\d+s\b|\dm \d|1,204/);
    expect(t.line("├─ Checkout")).toMatch(/Checkout\s+✓\s*$/);
    expect(t.line("Unit tests")).toMatch(/Unit tests\s+✗\s*$/);
    expect(t.line("Publish image")).toMatch(/Publish image\s+–\s*$/);
    expect(t.line("Tests")).toMatch(/└─ Tests\s+✗\s*$/);
    expect(t.line("CartTest › roundsDiscountsToCents")).not.toContain("✗");
    await t.activate("Unit tests");
    expect(t.openBuild).toHaveBeenLastCalledWith(run, pipeline, 2);
    await t.activate("├─ Checkout");
    expect(t.openBuild).toHaveBeenLastCalledWith(run, pipeline, 1);
    await t.activate("CartTest › roundsDiscountsToCents");
    expect(t.openTest).toHaveBeenLastCalledWith(run, [failedTest], 0);
  });
});

test("build without stages shows Console row; Reload retries missing test report", async () => {
  const noStages = { ...pipeline, steps: [], tests: undefined };
  await withSetup(await renderJenkinsTab([noStages]), async t => {
    expect(t.line("Console")).toMatch(/└─ Console\s+✗\s*$/);
    await t.activate("Console");
    expect(t.openBuild).toHaveBeenLastCalledWith(run, noStages, 0);
  });

  const { tests: _, ...withoutReport } = pipeline;
  let fetches = 0;
  await withSetup(await renderJenkinsTab(() => (++fetches === 1 ? [withoutReport] : [pipeline])), async t => {
    expect(t.frame()).not.toContain("└─ Tests");
    await t.activate("Reload commit");
    expect(fetches).toBe(2);
    expect(t.line("Tests")).toMatch(/└─ Tests\s+✗\s*$/);
  });
});
