import { expect, mock, spyOn, test } from "bun:test";
import type { KeyEvent } from "@opentui/core";
import { batch, createSignal, Show } from "solid-js";
import * as browser from "../../../adapters/system/open-url";
import type { ProviderTreeJob, ProviderTreeNote, ProviderTreeRun } from "../../../core/ci/run-tree";
import { GITHUB_RUN_COPY } from "../../../core/github/copies";
import { deferred, makeNavRef } from "../../../testing/fixtures";
import { testRender } from "../../../testing/render";
import { rgba, screenHelpers, withSetup } from "../../../testing/ui-harness";
import { eventually, pause, settle, waitFor, waitForFrame } from "../../../testing/wait";
import { HoverTipHost } from "../../components/hover-tip";
import { createThemeState, ThemeContext } from "../../context/theme";
import { createDetailMemory, type DetailMemory } from "../../hooks/detail-memory";
import * as clipboard from "../../hooks/use-clipboard";
import { ProviderRunTree, type ProviderRunTreeProps } from "./provider-run-tree";

const date = "2026-01-01T00:00:00Z";
const RUN_URL = "https://github.com/o/r/actions/runs/1";
const JOB_URL = "https://github.com/o/r/actions/runs/1/job/2";

const run = (status: string, conclusion: string | null, updatedAt = date): ProviderTreeRun<null> => ({
  id: "run-1",
  label: "CI",
  status,
  conclusion,
  runNumber: 7,
  updatedAt,
  url: RUN_URL,
  raw: null,
});

const job = (status: string, conclusion: string | null, stepStatus: string): ProviderTreeJob<null> => ({
  id: "job-1",
  name: "build",
  status,
  conclusion,
  completedAt: status === "completed" ? date : null,
  url: JOB_URL,
  steps: [
    { id: "step-1", name: "compile", status: stepStatus, conclusion: stepStatus === "completed" ? "success" : null },
  ],
  raw: null,
});

const attemptJob = (id: string, name: string, attempt: number, conclusion: string) => ({
  ...job("completed", conclusion, "completed"),
  id,
  name,
  attempt,
});

async function renderTree(
  options: {
    runs?: ProviderTreeRun<null>[];
    jobs?: ProviderTreeJob<null>[];
    fetchJobs?: (run: ProviderTreeRun<null>) => Promise<{ jobs: ProviderTreeJob<null>[]; error: string | null }>;
    onOpenNote?: (note: ProviderTreeNote) => void;
    onReloadCommit?: (() => Promise<void>) | null;
    memory?: DetailMemory;
    cancelled?: "cancelled" | "aborted";
    mouse?: boolean;
    focused?: boolean;
    width?: number;
    boxWidth?: number;
    height?: number;
    openFailedRun?: boolean;
    targetRunId?: string;
    targetColor?: string;
    targetOpenDelayMs?: number;
    skipSettle?: boolean;
    copyRun?: ProviderRunTreeProps<null, null>["copyRun"];
  } = {},
) {
  const [runs, setRuns] = createSignal(options.runs ?? [run("in_progress", null, "2026-01-01T00:01:00Z")]);
  const [cursor, setCursor] = createSignal(0);
  const [focused, setFocused] = createSignal(options.focused ?? true);
  const [mounted, setMounted] = createSignal(true);
  const [dataKey, setDataKey] = createSignal("sha");
  let jobs = options.jobs ?? [job("in_progress", null, "in_progress")];
  const fetchJobs = mock(options.fetchJobs ?? (async () => ({ jobs, error: null })));
  const reload = mock(async () => {});
  const shortcut = mock((_shortcut: { key: string; desc: string } | null) => {});
  const navRef = makeNavRef();
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <HoverTipHost>
          <box width={options.boxWidth ?? 70} flexDirection="column">
            <Show when={mounted()}>
              <ProviderRunTree
                runs={runs()}
                navRef={navRef}
                detailCursorIndex={cursor}
                detailFocused={focused}
                setDetailCursorAction={() => {}}
                setDetailCursorIndex={setCursor}
                setDetailCursorShortcut={shortcut}
                fetchJobsForRun={fetchJobs}
                debugSource="GitHub"
                dataKey={dataKey()}
                memory={options.memory}
                summaryLabel="total workflow runs"
                onReloadCommit={options.onReloadCommit === null ? undefined : (options.onReloadCommit ?? reload)}
                onOpenNote={options.onOpenNote}
                noteAction="view in log"
                cancelled={options.cancelled}
                openFailedRun={options.openFailedRun}
                targetRunId={options.targetRunId}
                targetColor={options.targetColor}
                targetOpenDelayMs={options.targetOpenDelayMs}
                copyRun={options.copyRun}
              />
            </Show>
          </box>
        </HoverTipHost>
      </ThemeContext.Provider>
    ),
    {
      width: options.width ?? 80,
      height: options.height ?? 20,
      ...(options.mouse ? { useMouse: true, enableMouseMovement: true } : {}),
    },
  );
  if (!options.skipSettle) await settle(setup);
  const s = screenHelpers(setup);
  const press = (name: string) => navRef.handleKey?.({ name, ctrl: false, meta: false } as KeyEvent) ?? false;
  return {
    ...setup,
    ...s,
    navRef,
    fetchJobs,
    reload,
    shortcut,
    cursor,
    setCursor,
    setFocused,
    setRuns,
    setMounted,
    setDataKey,
    press,
    settle: () => settle(setup),
    setJobs: (next: ProviderTreeJob<null>[]) => (jobs = next),
  };
}

test("Reload commit refreshes the jobs and steps of an expanded run that was still running", async () => {
  await withSetup(await renderTree(), async t => {
    t.setCursor(1);
    t.navRef.activateCurrentItem();
    await t.settle();
    expect(t.fetchJobs).toHaveBeenCalledTimes(1);
    expect(t.frame()).toContain("compile");
    t.setJobs([job("completed", "success", "completed")]);
    t.setCursor(0);
    t.navRef.activateCurrentItem();
    await t.settle();
    expect(t.reload).toHaveBeenCalledTimes(1);
    expect(t.fetchJobs).toHaveBeenCalledTimes(2);
    expect(t.frame()).not.toContain("compile");
    const childRows = t.rows().filter(line => line.includes("build"));
    expect(childRows).toHaveLength(1);
    expect(childRows[0]).toContain("✓");
  });
});

test("Reload commit that answers after the tree closed reads no jobs again", async () => {
  const reloaded = deferred();
  await withSetup(await renderTree({ onReloadCommit: () => reloaded.promise }), async t => {
    t.setCursor(1);
    t.navRef.activateCurrentItem();
    await t.settle();
    expect(t.fetchJobs).toHaveBeenCalledTimes(1);
    t.setCursor(0);
    t.navRef.activateCurrentItem();
    t.setMounted(false);
    await t.settle();
    reloaded.resolve();
    await t.settle();
    expect(t.fetchJobs).toHaveBeenCalledTimes(1);
  });
});

test("rows give names and marks only; a passed job is one row, a failed or running one lists its steps", async () => {
  const step = (id: string, name: string, conclusion: string, completedAt = "2026-01-01T00:01:30Z") => ({
    id,
    name,
    status: "completed",
    conclusion,
    startedAt: date,
    completedAt,
  });
  await withSetup(await renderTree(), async t => {
    t.setJobs([
      {
        ...job("completed", "success", "completed"),
        id: "j-build",
        name: "build",
        completedAt: "2026-01-01T00:02:17Z",
        steps: [step("s1", "compile", "success")],
      },
      {
        ...job("completed", "failure", "completed"),
        id: "j-test",
        name: "test",
        completedAt: "2026-01-01T00:05:17Z",
        steps: [step("s2", "Run tests", "failure"), step("s3", "Upload coverage", "skipped", date)],
        notesLabel: "Annotations",
        notes: [{ id: "a1", mark: "fail", text: "src/a.test.ts:1  boom" }],
      },
    ]);
    t.setRuns([run("completed", "failure", "2026-01-01T00:05:17Z")]);
    await t.settle();
    t.setCursor(1);
    t.navRef.activateCurrentItem();
    await t.settle();
    expect(t.frame()).not.toMatch(/\d+ steps?\b|\b\d+s\b|\b\d+m \d+s\b|~/);
    expect(t.line("CI #7")).toMatch(/✗\s*$/);
    expect(t.line("build")).toMatch(/├─ build\s+✓\s*$/);
    expect(t.frame()).not.toContain("compile");
    expect(t.line("test")).toMatch(/└─ test\s+✗\s*$/);
    expect(t.line("Run tests")).toMatch(/├─ Run tests\s+✗\s*$/);
    expect(t.line("Upload coverage")).toMatch(/├─ Upload coverage\s+–\s*$/);
    expect(t.line("Annotations")).toMatch(/└─ Annotations\s*$/);
  });
});

test("o opens the selected run or job page, and the footer offers it only on rows that have one", async () => {
  const openUrl = spyOn(browser, "openUrl").mockImplementation(async () => true);
  try {
    await withSetup(await renderTree(), async t => {
      expect(t.shortcut).toHaveBeenLastCalledWith(null);
      expect(t.press("o")).toBe(false);
      t.setCursor(1);
      await t.settle();
      expect(t.shortcut).toHaveBeenLastCalledWith({ key: "o", desc: "open" });
      expect(t.press("o")).toBe(true);
      expect(openUrl).toHaveBeenLastCalledWith(RUN_URL);
      t.navRef.activateCurrentItem();
      await t.settle();
      t.setCursor(2);
      await t.settle();
      expect(t.press("o")).toBe(true);
      expect(openUrl).toHaveBeenLastCalledWith(JOB_URL);
      t.setRuns([{ ...run("completed", "success", "2026-01-01T00:05:00Z"), url: undefined }]);
      t.setCursor(1);
      await t.settle();
      expect(t.shortcut).toHaveBeenLastCalledWith(null);
      expect(t.press("o")).toBe(false);
      expect(openUrl).toHaveBeenCalledTimes(2);
    });
  } finally {
    openUrl.mockRestore();
  }
});

test("a job's notes follow its steps under their label; Enter opens one and o opens its page", async () => {
  const openUrl = spyOn(browser, "openUrl").mockImplementation(async () => true);
  const opened = mock((_note: ProviderTreeNote) => {});
  try {
    await withSetup(await renderTree({ onOpenNote: opened }), async t => {
      t.setJobs([
        {
          ...job("completed", "failure", "completed"),
          notesLabel: "Annotations",
          notes: [
            { id: "a1", mark: "fail", text: "src/auth.test.ts:42  Expected 200, received 401" },
            { id: "a2", mark: "warning", text: "src/api.ts:17  'token' is deprecated", url: "https://example.com/a2" },
          ],
        },
      ]);
      t.setRuns([run("completed", "failure", "2026-01-01T00:05:00Z")]);
      t.setCursor(1);
      await t.settle();
      t.navRef.activateCurrentItem();
      await t.settle();
      expect(t.lineIndex("compile")).toBeLessThan(t.lineIndex("Annotations"));
      expect(t.line("compile")).toContain("├─ compile");
      expect(t.line("Annotations")).toMatch(/└─ Annotations\s*$/);
      expect(t.line("Expected 200")).toContain("├─ ✗ src/auth.test.ts:42  Expected 200, received 401");
      expect(t.line("deprecated")).toContain("└─ ! src/api.ts:17");
      t.setCursor(3);
      await t.settle();
      t.navRef.activateCurrentItem();
      expect(opened.mock.calls.at(-1)?.[0]).toMatchObject({ id: "a1" });
      expect(t.press("o")).toBe(true);
      expect(openUrl).toHaveBeenLastCalledWith(JOB_URL);
      t.setCursor(4);
      await t.settle();
      expect(t.press("o")).toBe(true);
      expect(openUrl).toHaveBeenLastCalledWith("https://example.com/a2");
    });
  } finally {
    openUrl.mockRestore();
  }
});

test("a re-run shows its latest attempt's jobs; earlier attempts fold into rows at the end", async () => {
  const openUrl = spyOn(browser, "openUrl").mockImplementation(async () => true);
  try {
    await withSetup(await renderTree(), async t => {
      t.setJobs([
        attemptJob("j1", "lint", 1, "success"),
        attemptJob("j2", "test-first", 1, "failure"),
        attemptJob("j3", "lint", 2, "success"),
        attemptJob("j4", "test-again", 2, "success"),
      ]);
      t.setRuns([run("completed", "success", "2026-01-01T00:05:00Z")]);
      t.setCursor(1);
      await t.settle();
      t.navRef.activateCurrentItem();
      await t.settle();
      expect(t.line("CI #7")).toContain("CI #7  attempt 2");
      expect(t.frame()).toContain("test-again");
      expect(t.frame()).not.toContain("test-first");
      expect(t.line("attempt 1")).toMatch(/└─ ▸ attempt 1/);
      expect(t.line("attempt 1")).toContain("✗");
      t.setCursor(4);
      await t.settle();
      expect(t.press("o")).toBe(true);
      expect(openUrl).toHaveBeenLastCalledWith(`${RUN_URL}/attempts/1`);
      t.navRef.activateCurrentItem();
      await t.settle();
      expect(t.line("attempt 1")).toMatch(/└─ ▾ attempt 1/);
      expect(t.line("test-first")).toMatch(/ {6}└─ test-first/);
      expect(t.lineIndex("test-again")).toBeLessThan(t.lineIndex("attempt 1"));
    });
  } finally {
    openUrl.mockRestore();
  }
});

test("an expanded run whose status changes on auto refresh reloads its jobs", async () => {
  await withSetup(await renderTree(), async t => {
    t.setCursor(1);
    t.navRef.activateCurrentItem();
    await t.settle();
    expect(t.fetchJobs).toHaveBeenCalledTimes(1);
    t.setJobs([job("completed", "success", "completed")]);
    t.setRuns([run("completed", "success", "2026-01-01T00:05:00Z")]);
    await t.settle();
    expect(t.fetchJobs).toHaveBeenCalledTimes(2);
    expect(t.frame()).not.toContain("●");
  });
});

test("an expanded run still running reloads its jobs on every auto refresh, also when nothing about it changed", async () => {
  await withSetup(await renderTree(), async t => {
    t.setCursor(1);
    t.navRef.activateCurrentItem();
    await t.settle();
    expect(t.fetchJobs).toHaveBeenCalledTimes(1);
    t.setRuns([run("in_progress", null, "2026-01-01T00:01:00Z")]);
    await t.settle();
    expect(t.fetchJobs).toHaveBeenCalledTimes(2);
    t.setJobs([job("completed", "success", "completed")]);
    t.setRuns([run("completed", "success", "2026-01-01T00:05:00Z")]);
    await t.settle();
    expect(t.fetchJobs).toHaveBeenCalledTimes(3);
    t.setRuns([run("completed", "success", "2026-01-01T00:05:00Z")]);
    await t.settle();
    expect(t.fetchJobs).toHaveBeenCalledTimes(3);
  });
});

test("failure first: focusing the tab opens the first failed run with the cursor on its failed job, scrolled to", async () => {
  await withSetup(
    await renderTree({
      runs: [
        { ...run("completed", "success", "2026-01-01T00:01:00Z"), id: "ok", label: "Lint" },
        { ...run("completed", "failure", "2026-01-01T00:02:00Z"), id: "bad", label: "Tests" },
      ],
      jobs: [
        { ...job("completed", "success", "completed"), id: "unit", name: "unit" },
        { ...job("completed", "failure", "completed"), id: "e2e", name: "e2e" },
      ],
      focused: false,
      onReloadCommit: null,
      skipSettle: true,
    }),
    async t => {
      await t.flush();
      expect(t.fetchJobs).not.toHaveBeenCalled();
      // The panel's: a short dialog shows the row the cursor lands on, so its footer says what Enter does for it.
      const scrollToCursor = mock(() => {});
      t.navRef.scrollToCursor = scrollToCursor;
      t.setFocused(true);
      for (let i = 0; i < 5; i++) {
        await settle();
        await t.flush();
      }
      expect(t.fetchJobs).toHaveBeenCalledTimes(1);
      expect(t.fetchJobs.mock.calls[0]?.[0]).toMatchObject({ id: "bad" });
      expect(t.cursor()).toBe(3);
      expect(scrollToCursor).toHaveBeenCalled();
    },
  );
});

test("failure first again on a commit visited before, after one whose tab never had the keyboard", async () => {
  await withSetup(
    await renderTree({
      runs: [{ ...run("completed", "failure", "2026-01-01T00:02:00Z"), id: "bad", label: "Tests" }],
      jobs: [{ ...job("completed", "failure", "completed"), id: "e2e", name: "e2e" }],
      onReloadCommit: null,
    }),
    async t => {
      await t.settle();
      expect(t.fetchJobs).toHaveBeenCalledTimes(1);
      // Away to another commit with the graph's keyboard, then back, and into the tab again.
      t.setFocused(false);
      t.setDataKey("other");
      await t.settle();
      t.setDataKey("sha");
      await t.settle();
      t.setFocused(true);
      await t.settle();
      expect(t.fetchJobs).toHaveBeenCalledTimes(2);
      expect(t.frame()).toContain("e2e");
    },
  );
});

test("a cursored run whose name does not fit banner-scrolls instead of truncating", async () => {
  const long = "Workflow-with-a-name-far-too-long-for-this-panel-END";
  await withSetup(
    await renderTree({
      runs: [{ ...run("completed", "success", "2026-01-01T00:01:00Z"), label: long }],
      jobs: [],
      focused: false,
      onReloadCommit: null,
      openFailedRun: false,
      boxWidth: 40,
      width: 50,
      height: 8,
      skipSettle: true,
    }),
    async t => {
      await t.flush();
      await settle();
      await t.flush();
      const row = () => t.line("▸");
      expect(row()).toContain("…");
      const width = row().length;
      t.setFocused(true);
      // The banner's own pause (1.5 s) before it moves: the app's timing, as the cursored row has it.
      await eventually(async () => {
        await t.flush();
        expect(row()).not.toContain("…");
      });
      expect(row()).not.toContain("Workflow-with-a-name-far");
      expect(row().trimEnd().length).toBeLessThanOrEqual(width);
    },
  );
});

test("jobs that fail to load show the reason under the run", async () => {
  await withSetup(
    await renderTree({
      runs: [run("completed", "success", "2026-01-01T00:01:00Z")],
      fetchJobs: async () => ({ jobs: [], error: "GitHub jobs failed." }),
      onReloadCommit: null,
      height: 10,
      skipSettle: true,
    }),
    async t => {
      await t.flush();
      t.navRef.activateCurrentItem();
      for (let i = 0; i < 5; i++) {
        await settle();
        await t.flush();
      }
      expect(t.frame()).toContain("└─ GitHub jobs failed.");
      expect(t.frame()).not.toContain("Unavailable");
    },
  );
});

test("a run that changes while its jobs are loading loads them again once that request settles", async () => {
  await withSetup(await renderTree(), async t => {
    let release!: () => void;
    t.fetchJobs.mockImplementationOnce(
      () =>
        new Promise(
          resolve => (release = () => resolve({ jobs: [job("in_progress", null, "in_progress")], error: null })),
        ),
    );
    t.setCursor(1);
    t.navRef.activateCurrentItem();
    await t.settle();
    expect(t.fetchJobs).toHaveBeenCalledTimes(1);
    t.setJobs([job("completed", "success", "completed")]);
    t.setRuns([run("completed", "success", "2026-01-01T00:05:00Z")]);
    await t.settle();
    release();
    await t.settle();
    expect(t.fetchJobs).toHaveBeenCalledTimes(2);
    for (const line of t.rows().filter(l => l.includes("build") || l.includes("compile"))) expect(line).toContain("✓");
  });
});

test("Reload refreshes a completed job whose step was still running", async () => {
  await withSetup(await renderTree(), async t => {
    t.setRuns([run("completed", "success", "2026-01-01T00:05:00Z")]);
    t.setJobs([job("completed", "success", "in_progress")]);
    await t.settle();
    t.setCursor(1);
    t.navRef.activateCurrentItem();
    await t.settle();
    expect(t.fetchJobs).toHaveBeenCalledTimes(1);
    t.setJobs([job("completed", "success", "completed")]);
    t.setCursor(0);
    t.navRef.activateCurrentItem();
    await t.settle();
    expect(t.fetchJobs).toHaveBeenCalledTimes(2);
  });
});

test("wide-character run names are cut by terminal columns, keeping the ellipsis visible", async () => {
  await withSetup(
    await renderTree({
      runs: [{ ...run("completed", "success", "2026-01-01T00:01:00Z"), label: `${"界".repeat(30)}END` }],
      jobs: [],
      focused: false,
      onReloadCommit: null,
      boxWidth: 40,
      width: 50,
      height: 8,
      skipSettle: true,
    }),
    async t => {
      for (let i = 0; i < 3; i++) {
        await settle();
        await t.flush();
      }
      expect(t.line("▸")).toContain("…");
      expect(t.line("▸")).toContain("✓");
    },
  );
});

test("open runs and attempts come back as they were when the tree mounts again, without reading the jobs again", async () => {
  await withSetup(await renderTree({ memory: createDetailMemory() }), async t => {
    t.setJobs([attemptJob("j1", "test-first", 1, "failure"), attemptJob("j2", "test-again", 2, "success")]);
    t.setRuns([run("completed", "success", "2026-01-01T00:05:00Z")]);
    t.setCursor(1);
    await t.settle();
    t.navRef.activateCurrentItem();
    await t.settle();
    t.setCursor(3);
    t.navRef.activateCurrentItem();
    await t.settle();
    expect(t.frame()).toContain("test-first");
    expect(t.fetchJobs).toHaveBeenCalledTimes(1);
    t.setMounted(false);
    await t.settle();
    expect(t.frame()).not.toContain("CI #7");
    t.setMounted(true);
    await t.settle();
    expect(t.line("CI #7")).toContain("▾");
    expect(t.line("attempt 1")).toContain("▾");
    expect(t.frame()).toContain("test-first");
    expect(t.fetchJobs).toHaveBeenCalledTimes(1);
    t.setMounted(false);
    t.setDataKey("other");
    await t.settle();
    t.setMounted(true);
    await t.settle();
    expect(t.frame()).not.toContain("test-again");
  });
});

test("a run whose jobs were still loading when the tree went away loads them when it mounts again", async () => {
  await withSetup(await renderTree({ memory: createDetailMemory() }), async t => {
    let answer: (() => void) | undefined;
    t.fetchJobs.mockImplementation(
      () =>
        new Promise(
          resolve => (answer = () => resolve({ jobs: [job("in_progress", null, "in_progress")], error: null })),
        ),
    );
    t.setCursor(1);
    t.navRef.activateCurrentItem();
    await t.settle();
    expect(t.fetchJobs).toHaveBeenCalledTimes(1);
    t.setMounted(false);
    await t.settle();
    answer?.();
    t.setMounted(true);
    await t.settle();
    expect(t.fetchJobs).toHaveBeenCalledTimes(2);
    answer?.();
    await t.settle();
    expect(t.frame()).toContain("compile");
  });
});

test("the dashboard's event: its run opens at once and is marked, and the tab's focus starts on it", async () => {
  await withSetup(
    await renderTree({
      runs: [
        { ...run("completed", "failure", "2026-01-01T00:03:00Z"), id: "failed", label: "Lint", runNumber: 9 },
        { ...run("completed", "success", "2026-01-01T00:02:00Z"), id: "event", label: "Deploy", runNumber: 8 },
      ],
      jobs: [job("completed", "success", "completed")],
      focused: false,
      onReloadCommit: null,
      targetRunId: "event",
      targetColor: "#00ff00",
      width: 70,
      skipSettle: true,
    }),
    async t => {
      const frame = await waitForFrame(t, "▾ Deploy #8");
      expect(frame).toContain("▾ Deploy #8");
      expect(frame).toContain("▸ Lint #9");
      expect(t.fetchJobs).toHaveBeenCalledTimes(1);
      const y = frame.split("\n").findIndex(line => line.includes("Deploy #8"));
      expect(t.captureSpans().lines[y]?.spans.find(span => span.text.includes("Deploy"))?.fg).toEqual(rgba("#00ff00"));
      t.setFocused(true);
      await t.renderOnce();
      expect(t.cursor()).toBe(1);
      expect(t.frame()).toContain("▸ Lint #9");
    },
  );
});

test("the dashboard's event: ← then → back into the tab starts on the event's run again, not on the first row", async () => {
  await withSetup(
    await renderTree({
      runs: [
        { ...run("completed", "failure", "2026-01-01T00:03:00Z"), id: "failed", label: "Lint", runNumber: 9 },
        { ...run("completed", "success", "2026-01-01T00:02:00Z"), id: "event", label: "Deploy", runNumber: 8 },
      ],
      jobs: [job("completed", "success", "completed")],
      focused: false,
      targetRunId: "event",
      width: 70,
    }),
    async t => {
      await waitForFrame(t, "▾ Deploy #8");
      t.setFocused(true);
      await t.settle();
      const onEvent = t.cursor();
      // ← leaves the tab, → comes back to it with the cursor at the top (the dashboard's focusDashboardTab).
      t.setFocused(false);
      await t.settle();
      batch(() => {
        t.setCursor(0);
        t.setFocused(true);
      });
      await t.settle();
      expect(t.cursor()).toBe(onEvent);
    },
  );
});

test("browsing past an event loads nothing: its run opens once the selection stays on it, or at once with the focus", async () => {
  await withSetup(
    await renderTree({
      runs: [{ ...run("completed", "success", date), id: "event", label: "Deploy" }],
      jobs: [job("completed", "success", "completed")],
      focused: false,
      onReloadCommit: null,
      targetRunId: "event",
      targetOpenDelayMs: 60,
      width: 70,
      height: 12,
      skipSettle: true,
    }),
    async t => {
      await pause(15);
      t.setMounted(false);
      await pause(80);
      expect(t.fetchJobs).not.toHaveBeenCalled();
      t.setMounted(true);
      await waitForFrame(t, "▾ Deploy");
      expect(t.fetchJobs).toHaveBeenCalledTimes(1);
    },
  );
});

test("a tree that is gone leaves no Enter action behind for what shows next (the dashboard's Info)", async () => {
  await withSetup(await renderTree(), async t => {
    t.setCursor(0);
    t.setMounted(false);
    await t.settle();
    t.navRef.activateCurrentItem();
    await t.settle();
    expect(t.reload).not.toHaveBeenCalled();
  });
});

test("a run's, job's or step's mark says its status under the mouse, in the tab legend's words", async () => {
  const hoverMark = async (tree: Awaited<ReturnType<typeof renderTree>>, mark: string, shows: string) => {
    const lines = tree.rows();
    const row = lines.findIndex(line => line.trimEnd().endsWith(mark));
    await tree.mockMouse.moveTo(lines[row]?.lastIndexOf(mark) ?? 0, row);
    // Its tooltip: on a slow runner a frame later.
    await waitForFrame(tree, shows);
  };
  await withSetup(await renderTree({ mouse: true }), async t => {
    await hoverMark(t, "●", "│ running │");
    t.setRuns([run("completed", "failure", "2026-01-01T00:02:00Z")]);
    await t.settle();
    await hoverMark(t, "✗", "│ failed │");
  });
  await withSetup(await renderTree({ mouse: true, cancelled: "aborted" }), async jenkins => {
    jenkins.setRuns([run("completed", "cancelled", "2026-01-01T00:02:00Z")]);
    await jenkins.settle();
    await hoverMark(jenkins, "○", "│ aborted │");
  });
});

test("an open run ends in its copy row: it reads what it needs, then copies the run with every attempt's jobs", async () => {
  const [copied, setCopied] = createSignal<string | null>(null);
  const copy = mock((_text: string, id: string) => setCopied(id));
  const clipboardSpy = spyOn(clipboard, "useClipboard").mockImplementation((() => ({
    copiedId: copied,
    copyToClipboard: copy,
  })) as unknown as typeof clipboard.useClipboard);
  let finish!: (text: string) => void;
  const json = mock(
    (_run: ProviderTreeRun<null>, _jobs: ProviderTreeJob<null>[], _signal: AbortSignal) =>
      new Promise<string>(resolve => {
        finish = resolve;
      }),
  );
  try {
    await withSetup(await renderTree({ copyRun: { copy: GITHUB_RUN_COPY, json } }), async t => {
      const jobs = [attemptJob("j1", "test-first", 1, "failure"), attemptJob("j2", "test-again", 2, "success")];
      t.setJobs(jobs);
      t.setRuns([run("completed", "success", "2026-01-01T00:05:00Z")]);
      t.setCursor(1);
      await t.settle();
      t.navRef.activateCurrentItem();
      await t.settle();
      // After the latest attempt's jobs, before the earlier attempts.
      expect(t.line("test-again")).toMatch(/├─ test-again/);
      expect(t.line("Copy run as JSON")).toMatch(/├─ Copy run as JSON/);
      expect(t.lineIndex("Copy run as JSON")).toBeLessThan(t.lineIndex("attempt 1"));
      // Reload, the run, its job, then the copy row.
      t.setCursor(3);
      await t.settle();
      t.navRef.activateCurrentItem();
      await t.settle();
      expect(t.line("Copy run as JSON")).toContain("fetching…");
      expect(json.mock.calls[0]?.[1].map(entry => entry.name)).toEqual(["test-first", "test-again"]);
      // A second Enter while it reads starts nothing.
      t.navRef.activateCurrentItem();
      expect(json).toHaveBeenCalledTimes(1);
      // The copy carries its prompt (Menu → Prompts) as the JSON's first field: the default, as nothing changed it.
      finish(JSON.stringify({ run: 7 }, null, 2));
      await eventually(() =>
        expect(copy).toHaveBeenCalledWith(
          `{\n  "prompt": ${JSON.stringify(GITHUB_RUN_COPY.prompt)},\n  "run": 7\n}`,
          "copy:run-1",
        ),
      );
      await t.settle();
      expect(t.line("Copy run as JSON")).toContain("✓ copied");
      expect(t.line("Copy run as JSON")).not.toContain("fetching…");
    });
  } finally {
    clipboardSpy.mockRestore();
  }
});

test("a copy that fails says so beside its row, one that is stopped says nothing", async () => {
  const clipboardSpy = spyOn(clipboard, "useClipboard").mockImplementation((() => ({
    // An earlier copy's `✓ copied` still shows: the failed one says so all the same.
    copiedId: () => "copy:run-1",
    copyToClipboard: () => false,
  })) as unknown as typeof clipboard.useClipboard);
  let outcome: "clipboard" | "error" | "aborted" = "clipboard";
  const json = mock(async () => {
    if (outcome === "error") throw new Error("boom");
    if (outcome === "aborted") throw new DOMException("The operation was aborted.", "AbortError");
    return "{}";
  });
  try {
    await withSetup(await renderTree({ copyRun: { copy: GITHUB_RUN_COPY, json } }), async t => {
      t.setJobs([job("completed", "failure", "completed")]);
      t.setRuns([run("completed", "failure", "2026-01-01T00:05:00Z")]);
      t.setCursor(1);
      await t.settle();
      t.navRef.activateCurrentItem();
      await t.settle();
      t.setCursor(3);
      await t.settle();
      for (const [kind, shown] of [
        ["clipboard", true],
        ["error", true],
        ["aborted", false],
      ] as const) {
        outcome = kind;
        t.navRef.activateCurrentItem();
        await eventually(async () => {
          await t.settle();
          if (shown) {
            expect(t.line("Copy run as JSON")).toContain("✗ not copied");
            expect(t.line("Copy run as JSON")).not.toContain("✓ copied");
          } else expect(json).toHaveBeenCalledTimes(3);
        });
        await t.settle();
        if (!shown) expect(t.line("Copy run as JSON")).not.toContain("not copied");
      }
    });
  } finally {
    clipboardSpy.mockRestore();
  }
});

test("without a copy row, a run's last job closes its tree", async () => {
  await withSetup(await renderTree(), async t => {
    t.setJobs([job("completed", "success", "completed")]);
    t.setRuns([run("completed", "success", "2026-01-01T00:05:00Z")]);
    t.setCursor(1);
    await t.settle();
    t.navRef.activateCurrentItem();
    await t.settle();
    expect(t.line("build")).toMatch(/└─ build/);
    expect(t.frame()).not.toContain("Copy run as JSON");
  });
});

test("a run opened earlier that brings no jobs leaves the cursor going to the run opened last", async () => {
  const waiting = new Map<string, (jobs: ProviderTreeJob<null>[]) => void>();
  await withSetup(
    await renderTree({
      runs: [
        { ...run("completed", "failure", "2026-01-01T00:02:00Z"), id: "a", label: "Lint" },
        { ...run("completed", "failure", "2026-01-01T00:01:00Z"), id: "b", label: "Tests" },
      ],
      onReloadCommit: null,
      openFailedRun: false,
      fetchJobs: r => new Promise(resolve => waiting.set(r.id, jobs => resolve({ jobs, error: null }))),
    }),
    async t => {
      t.setCursor(0);
      t.navRef.activateCurrentItem();
      t.setCursor(1);
      t.navRef.activateCurrentItem();
      await waitFor(() => waiting.size === 2);
      waiting.get("a")?.([]);
      await settle();
      waiting.get("b")?.([{ ...job("completed", "failure", "completed"), id: "e2e", name: "e2e" }]);
      // Lint, Tests, then Tests' failed job.
      await eventually(() => expect(t.cursor()).toBe(2));
    },
  );
});

test("a run that moved on while open: its copy waits for the jobs read again, so the run and its jobs agree", async () => {
  const copy = mock((_text: string, _id: string) => true);
  const clipboardSpy = spyOn(clipboard, "useClipboard").mockImplementation((() => ({
    copiedId: () => null,
    copyToClipboard: copy,
  })) as unknown as typeof clipboard.useClipboard);
  const json = mock(async (r: ProviderTreeRun<null>, jobs: ProviderTreeJob<null>[]) =>
    JSON.stringify({ run: r.status, jobs: jobs.map(entry => entry.status) }),
  );
  const fresh = deferred<{ jobs: ProviderTreeJob<null>[]; error: string | null }>();
  let reads = 0;
  try {
    await withSetup(
      await renderTree({
        copyRun: { copy: GITHUB_RUN_COPY, json },
        fetchJobs: async () =>
          ++reads === 1 ? { jobs: [job("in_progress", null, "in_progress")], error: null } : fresh.promise,
      }),
      async t => {
        t.setCursor(1);
        await t.settle();
        t.navRef.activateCurrentItem();
        await waitForFrame(t, "Copy run as JSON");
        // It finished: its jobs are read again, the old ones still on screen.
        t.setRuns([run("completed", "failure", "2026-01-01T00:05:00Z")]);
        await eventually(() => expect(reads).toBe(2));
        await t.settle();
        t.setCursor(t.navRef.itemCount - 1);
        await t.settle();
        t.navRef.activateCurrentItem();
        await t.settle();
        expect(t.line("Copy run as JSON")).toContain("fetching…");
        expect(json).not.toHaveBeenCalled();
        fresh.resolve({ jobs: [job("completed", "failure", "completed")], error: null });
        await eventually(() => expect(copy).toHaveBeenCalledTimes(1));
        expect(JSON.parse(copy.mock.calls[0]?.[0] ?? "{}")).toMatchObject({ run: "completed", jobs: ["completed"] });
      },
    );
  } finally {
    fresh.resolve({ jobs: [], error: null });
    clipboardSpy.mockRestore();
  }
});
