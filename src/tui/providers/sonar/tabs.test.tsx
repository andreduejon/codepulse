/**
 * Sonar's Quality and Issues tabs rendered: Reload's busy state, the cursor, and what arrives late or for another
 * commit.
 */
import { expect, mock, spyOn, test } from "bun:test";
import { useKeyboard } from "@opentui/solid";
import { createSignal, type JSX } from "solid-js";
import { SONAR_ANALYSIS_COPY, SONAR_ISSUES_COPY } from "../../../core/sonar/copies";
import type { SonarService } from "../../../core/sonar/service";
import type { SonarAnalysis, SonarCommitData, SonarIssue, SonarIssues } from "../../../core/sonar/types";
import { testRender } from "../../../testing/render";
import { eventually } from "../../../testing/wait";
import { createAppState } from "../../context/state";
import { createThemeState, ThemeContext } from "../../context/theme";
import { handleDetailKey } from "../../hooks/handle-detail-keys";
import * as clipboard from "../../hooks/use-clipboard";
import type { DetailNavRef } from "../../types/detail-nav-ref";
import { SonarIssuesTab } from "./issues-tab";
import { SonarQualityGateTab } from "./quality-gate-tab";

const SHA = "a".repeat(40);
const OTHER = "b".repeat(40);

const analysis = (key: string, project = "42_shop:web", projectName = "shop"): SonarAnalysis => ({
  key,
  project,
  projectName,
  branch: "main",
  sonarBranch: "main",
  sha: SHA,
  date: "2026-12-02T10:00:00+0000",
  gate: "failed",
  conditions: [
    { metric: "new_coverage", passed: false, comparator: "LT", threshold: "80", actual: "72.5" },
    { metric: "new_violations", passed: true, comparator: "GT", threshold: "0", actual: "0" },
  ],
  measures: { ratings: { security: "A" }, coverage: 76.4, duplication: 2.4, issues: { security: 0 } },
  url: `https://sonar.example.com/dashboard?id=${project}`,
});

const issue = (key: string, severity: SonarIssue["severity"]): SonarIssue => ({
  key,
  rule: "java:S1",
  message: `${key} message`,
  file: "src/A.java",
  line: 3,
  severity,
  quality: "reliability",
  createdAt: "2026-12-01T10:00:00+0000",
  url: `https://sonar.example.com/issue/${key}`,
});

/** A promise settled from outside: what a slow Sonar answers, when the test says. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => {
    resolve = done;
  });
  return { promise, resolve };
}

type IssuesResult = Awaited<ReturnType<SonarService["fetchIssues"]>>;

async function render(
  tab: (props: {
    sha: string;
    loading: boolean;
    navRef: DetailNavRef;
    cursor: Pick<
      Parameters<typeof SonarIssuesTab>[0],
      "detailCursorIndex" | "detailFocused" | "setDetailCursorIndex" | "setDetailCursorAction"
    >;
  }) => JSX.Element,
) {
  const theme = createThemeState();
  const navRef: DetailNavRef = {
    itemCount: 0,
    itemRefs: [],
    activateCurrentItem: () => false,
    lastJumpFrom: null,
    pendingJumpDirection: null,
    scrollToFile: () => {},
  };
  /** What Enter copied, and under which row. */
  const copies = mock((_text: string, _id: string) => {});
  const clipboardSpy = spyOn(clipboard, "useClipboard").mockImplementation(() => ({
    copiedId: () => null,
    copyToClipboard: copies,
  }));
  const [sha, setSha] = createSignal(SHA);
  const [loading, setLoading] = createSignal(false);
  let app!: ReturnType<typeof createAppState>;
  const setup = await testRender(
    () => {
      app = createAppState(100, 0, 0);
      app.actions.setDetailFocused(true);
      useKeyboard(event =>
        handleDetailKey(event, {
          ...app,
          dialog: () => "detail",
          getDetailScrollboxRef: () => undefined,
          detailNavRef: navRef,
        }),
      );
      return (
        <ThemeContext.Provider value={theme}>
          <box width={90} flexDirection="column">
            {tab({
              get sha() {
                return sha();
              },
              get loading() {
                return loading();
              },
              navRef,
              cursor: {
                detailCursorIndex: app.state.detailCursorIndex,
                detailFocused: app.state.detailFocused,
                setDetailCursorIndex: app.actions.setDetailCursorIndex,
                setDetailCursorAction: app.actions.setDetailCursorAction,
              },
            })}
          </box>
        </ThemeContext.Provider>
      );
    },
    { width: 90, height: 60, kittyKeyboard: true },
  );
  const flush = () => setup.flush({ maxPasses: 20 });
  const frame = () => setup.captureCharFrame();
  const key = async (name: string) => {
    setup.mockInput.pressKey(name);
    await flush();
  };
  const dispose = async () => {
    try {
      await setup.dispose();
    } finally {
      clipboardSpy.mockRestore();
    }
  };
  await flush();
  return { ...setup, ...app, navRef, flush, frame, key, setSha, setLoading, dispose, copies };
}

function issuesTab(
  data: (sha: string) => SonarCommitData | null,
  fetchIssues: SonarService["fetchIssues"],
  fetchCommitData: (sha: string, force?: boolean) => Promise<void> = async () => {},
) {
  return render(props => (
    <SonarIssuesTab
      sha={props.sha}
      getCommitData={data}
      fetchIssues={fetchIssues}
      fetchCommitData={fetchCommitData}
      server={() => "https://sonar.example.com"}
      loading={props.loading}
      contentWidth={90}
      navRef={props.navRef}
      {...props.cursor}
    />
  ));
}

const issuesOf = (...list: SonarIssue[]): IssuesResult => ({
  kind: "issues",
  issues: { issues: list, total: list.length } satisfies SonarIssues,
});

test("Reload commit is busy until the branches and the newest analysis's issues are read again; pressed again, nothing", async () => {
  const one = analysis("an-1");
  const data = { sha: SHA, analyses: [one], queued: [] };
  const reloaded = deferred<void>();
  const fetchCommitData = mock((_sha: string, _force?: boolean) => reloaded.promise);
  const fetchIssues = mock(async (_analysis: SonarAnalysis, _signal?: AbortSignal, _force?: boolean) =>
    issuesOf(issue("i1", "high")),
  );
  const s = await issuesTab(() => data, fetchIssues, fetchCommitData);
  try {
    await eventually(() => expect(s.frame()).toContain("i1 message"));
    s.actions.setDetailCursorIndex(0);
    await s.key("RETURN");
    await eventually(() => expect(s.frame()).toContain("fetching analyses…"));
    await s.key("RETURN");
    expect(fetchCommitData).toHaveBeenCalledTimes(1);
    reloaded.resolve();
    // Then the newest analysis's issues, asked again (`force`).
    await eventually(() => expect(fetchIssues.mock.calls.some(call => call[2] === true)).toBe(true));
    await eventually(() => expect(s.frame()).not.toContain("fetching analyses…"));
  } finally {
    await s.dispose();
  }
});

test("Copy issues as JSON and Copy analysis as JSON carry their prompt as the JSON's first field", async () => {
  const data = { sha: SHA, analyses: [analysis("an-1")], queued: [] };
  const issues = await issuesTab(
    () => data,
    async () => issuesOf(issue("i1", "high")),
  );
  try {
    await eventually(() => expect(issues.frame()).toContain("i1 message"));
    // Reload, then Copy.
    issues.actions.setDetailCursorIndex(1);
    await issues.key("RETURN");
    const copied = JSON.parse(issues.copies.mock.calls.at(-1)?.[0] ?? "{}");
    expect(Object.keys(copied)[0]).toBe("prompt");
    expect(copied.prompt).toBe(SONAR_ISSUES_COPY.prompt);
  } finally {
    await issues.dispose();
  }
  const gate = await render(props => (
    <SonarQualityGateTab
      sha={props.sha}
      getCommitData={() => data}
      fetchCommitData={async () => {}}
      loading={props.loading}
      navRef={props.navRef}
      {...props.cursor}
    />
  ));
  try {
    await eventually(() => expect(gate.frame()).toContain("Copy analysis as JSON"));
    gate.actions.setDetailCursorIndex(1);
    await gate.key("RETURN");
    const copied = JSON.parse(gate.copies.mock.calls.at(-1)?.[0] ?? "{}");
    expect(Object.keys(copied)[0]).toBe("prompt");
    expect(copied.prompt).toBe(SONAR_ANALYSIS_COPY.prompt);
  } finally {
    await gate.dispose();
  }
});

test("a severity without issues is muted and the cursor passes it", async () => {
  const data = { sha: SHA, analyses: [analysis("an-1")], queued: [] };
  const s = await issuesTab(
    () => data,
    async () => issuesOf(issue("i1", "high")),
  );
  try {
    await eventually(() => expect(s.frame()).toContain("i1 message"));
    // Reload, Copy, Group by, the filter, HIGH, its issue: BLOCKER, MEDIUM, LOW and INFO aren't stops.
    expect(s.navRef.itemCount).toBe(6);
    expect(s.frame()).toContain("BLOCKER");
  } finally {
    await s.dispose();
  }
});

test("issues that arrive after another commit is shown stay out of it", async () => {
  const data = (sha: string) => (sha === SHA ? { sha: SHA, analyses: [analysis("an-1")], queued: [] } : null);
  const slow = deferred<IssuesResult>();
  const s = await issuesTab(data, () => slow.promise);
  try {
    await eventually(() => expect(s.frame()).toContain("fetching issues…"));
    s.setSha(OTHER);
    await s.flush();
    slow.resolve(issuesOf(issue("i1", "high")));
    await s.flush();
    expect(s.frame()).not.toContain("Copy issues as JSON");
    expect(s.frame()).not.toContain("i1 message");
    expect(s.frame()).toContain("Load commit");
  } finally {
    await s.dispose();
  }
});

test("issues not known, with nothing reading them, say so instead of fetching for ever", async () => {
  const data = { sha: SHA, analyses: [analysis("an-1")], queued: [] };
  const s = await issuesTab(
    () => data,
    async () => ({ kind: "unknown" }),
  );
  try {
    await eventually(() => expect(s.frame()).toContain("Its issues aren't read yet. Reload commit reads them."));
    expect(s.frame()).not.toContain("fetching issues…");
  } finally {
    await s.dispose();
  }
});

test("when the controls show above it once issues arrive, the cursor stays on its row", async () => {
  const data = {
    sha: SHA,
    analyses: [analysis("an-1"), analysis("an-2", "42_shop:api", "api")],
    queued: [],
  };
  const slow = deferred<IssuesResult>();
  const s = await issuesTab(
    () => data,
    () => slow.promise,
  );
  try {
    // Reload, then the two projects' rows: the cursor on api's.
    await eventually(() => expect(s.navRef.itemCount).toBe(3));
    s.actions.setDetailCursorIndex(2);
    await s.flush();
    slow.resolve(issuesOf(issue("i1", "high")));
    // Copy, Group by and the filter come above it: the cursor goes along with api's row.
    await eventually(() => expect(s.frame()).toContain("Copy issues as JSON"));
    const row = s.navRef.itemRefs[s.state.detailCursorIndex()];
    const apiRow = s
      .frame()
      .split("\n")
      .findIndex(line => line.includes("api · main"));
    expect(row?.screenY).toBe(apiRow);
  } finally {
    await s.dispose();
  }
});

test("the Dashboard's analysis gets the cursor once: closing its Conditions leaves the cursor there", async () => {
  const one = analysis("an-1");
  const [data, setData] = createSignal<SonarCommitData>({ sha: SHA, analyses: [one], queued: [] });
  const s = await render(props => (
    <SonarQualityGateTab
      sha={props.sha}
      getCommitData={() => data()}
      fetchCommitData={async () => {}}
      loading={props.loading}
      navRef={props.navRef}
      target="an-1"
      targetColor="#ff0000"
      {...props.cursor}
    />
  ));
  try {
    // Reload, Copy, then the analysis: the cursor starts on it.
    await eventually(() => expect(s.state.detailCursorIndex()).toBe(2));
    await s.key("ARROW_DOWN");
    await s.key("RETURN");
    expect(s.frame()).toContain("▸ Conditions");
    expect(s.state.detailCursorIndex()).toBe(3);
    // A refresh (the same analyses, a new array) leaves it there too.
    setData({ sha: SHA, analyses: [{ ...one }], queued: [] });
    await s.flush();
    expect(s.state.detailCursorIndex()).toBe(3);
  } finally {
    await s.dispose();
  }
});

test("the Dashboard's queued scan, or earlier analysis under a closed node, gets the cursor: the nodes above it open", async () => {
  const newest = analysis("an-2");
  const earlier = { ...analysis("an-1"), date: "2026-12-01T10:00:00+0000" };
  const scan = {
    id: "task-1",
    project: "42_shop:web",
    projectName: "shop",
    branch: "main",
    submittedAt: "2026-12-02T11:00:00+0000",
    startedAt: null,
    sha: SHA,
  };
  const data = { sha: SHA, analyses: [newest, earlier], queued: [scan] };
  // The newest analysis's node was closed before.
  const memory = <T,>(_key: string, init: () => T) => {
    const value = init() as { toggled?: Set<string> };
    value.toggled = new Set(["an-2"]);
    return value as T;
  };
  const [target, setTarget] = createSignal("task-1");
  const s = await render(props => (
    <SonarQualityGateTab
      sha={props.sha}
      getCommitData={() => data}
      fetchCommitData={async () => {}}
      loading={props.loading}
      navRef={props.navRef}
      memory={memory}
      target={target()}
      {...props.cursor}
    />
  ));
  try {
    // Reload, Copy, then the queued scan.
    await eventually(() => expect(s.state.detailCursorIndex()).toBe(2));
    setTarget("an-1");
    await eventually(() => expect(s.frame()).toContain("Earlier analyses of this commit"));
    const row = () => s.navRef.itemRefs[s.state.detailCursorIndex()];
    // The earlier analysis is the row right under its node.
    const line = s
      .frame()
      .split("\n")
      .findIndex(text => text.includes("Earlier analyses of this commit"));
    expect(line).toBeGreaterThan(0);
    await eventually(() => expect(row()?.screenY).toBe(line + 1));
  } finally {
    await s.dispose();
  }
});

test("Reload commit's row is busy until its fetch is done, also while it waits; muted while Sonar can't be asked", async () => {
  const data = { sha: SHA, analyses: [analysis("an-1")], queued: [] };
  const waiting = deferred<void>();
  const [unavailable, setUnavailable] = createSignal<string | null>(null);
  const s = await render(props => (
    <SonarQualityGateTab
      sha={props.sha}
      getCommitData={() => data}
      fetchCommitData={() => waiting.promise}
      loading={props.loading}
      unavailableReason={unavailable()}
      navRef={props.navRef}
      {...props.cursor}
    />
  ));
  try {
    s.actions.setDetailCursorIndex(0);
    await s.key("RETURN");
    await eventually(() => expect(s.frame()).toContain("fetching analyses…"));
    waiting.resolve();
    await eventually(() => expect(s.frame()).not.toContain("fetching analyses…"));
    const stops = s.navRef.itemCount;
    setUnavailable("Sonar unavailable. Missing SONAR_TOKEN.");
    await s.flush();
    // Shown, muted, but no cursor stop: one stop fewer.
    expect(s.frame()).toContain("Reload commit");
    await eventually(() => expect(s.navRef.itemCount).toBe(stops - 1));
  } finally {
    await s.dispose();
  }
});

test("another commit shown while Reload commit runs isn't busy, and its issues aren't read again", async () => {
  const data = (sha: string) => ({ sha, analyses: [{ ...analysis(sha === SHA ? "an-1" : "an-9"), sha }], queued: [] });
  const reloaded = deferred<void>();
  const fetchIssues = mock(async (_analysis: SonarAnalysis, _signal?: AbortSignal, _force?: boolean) =>
    issuesOf(issue("i1", "high")),
  );
  const s = await issuesTab(data, fetchIssues, () => reloaded.promise);
  try {
    await eventually(() => expect(s.frame()).toContain("i1 message"));
    s.actions.setDetailCursorIndex(0);
    await s.key("RETURN");
    await eventually(() => expect(s.frame()).toContain("fetching analyses…"));
    s.setSha(OTHER);
    await s.flush();
    expect(s.frame()).not.toContain("fetching analyses…");
    reloaded.resolve();
    await s.flush();
    // No forced read, of either commit's analysis.
    expect(fetchIssues.mock.calls.some(call => call[2] === true)).toBe(false);
  } finally {
    await s.dispose();
  }
});

test("the Quality tab as a CI tab's builds: queued and running scans, each analysis by its branch, its build Enter copies", async () => {
  const newest = { ...analysis("an-2"), build: "jenkins-shop-main-46" };
  const earlier = { ...analysis("an-1"), date: "2026-12-01T10:00:00+0000", build: "jenkins-shop-main-45" };
  const scan = (id: string, branch: string, startedAt: string | null) => ({
    id,
    project: "42_shop:web",
    projectName: "shop",
    branch,
    submittedAt: "2026-12-02T11:00:00+0000",
    startedAt,
    sha: SHA,
  });
  const data: SonarCommitData = {
    sha: SHA,
    analyses: [newest, earlier],
    queued: [scan("task-1", "develop", null), scan("task-2", "main", "2026-12-02T11:30:00+0000")],
  };
  const [projects, setProjects] = createSignal(1);
  const s = await render(props => (
    <SonarQualityGateTab
      sha={props.sha}
      getCommitData={() => data}
      fetchCommitData={async () => {}}
      projectCount={projects}
      loading={props.loading}
      navRef={props.navRef}
      {...props.cursor}
    />
  ));
  try {
    const line = (text: string) =>
      s
        .frame()
        .split("\n")
        .find(row => row.includes(text)) ?? "";
    // Every analysis of the commit, the earlier one too; a scan still to come is none.
    expect(line("total analyses")).toMatch(/total analyses\s+2\s*$/);
    // Named by their branch, as CI runs: the project only with several.
    expect(line("develop")).toMatch(/├─ develop\s+queued .* ●/);
    expect(line("running")).toMatch(/├─ main\s+running .* ●/);
    expect(s.frame()).not.toContain("shop ·");
    // Grey while it waits its turn, in the running color once Sonar runs it.
    const mark = (text: string) => {
      const row = s
        .frame()
        .split("\n")
        .findIndex(candidate => candidate.includes(text));
      return s.captureSpans().lines[row]?.spans.find(span => span.text.includes("●"))?.fg;
    };
    expect(mark("queued")).not.toEqual(mark("running"));
    // The newest analysis's build, first under it; the earlier one's after its date, once its node is open.
    expect(line("Build")).toContain("Build jenkins-shop-main-46");
    // Reload, Copy, the two scans, the analysis, then its build: Enter copies it, and the footer says copy.
    s.actions.setDetailCursorIndex(5);
    await s.flush();
    expect(s.state.detailCursorAction()).toBe("copy");
    await s.key("RETURN");
    expect(s.copies).toHaveBeenCalledWith("jenkins-shop-main-46", "an-2:build");
    const earlierNode = s
      .frame()
      .split("\n")
      .findIndex(text => text.includes("Earlier analyses of this commit"));
    expect(earlierNode).toBeGreaterThan(0);
    s.actions.setDetailCursorIndex(s.navRef.itemRefs.findIndex(ref => ref?.screenY === earlierNode));
    await s.flush();
    await s.key("RETURN");
    await eventually(() => expect(s.frame()).toContain("jenkins-shop-main-45"));
    // A second project configured meanwhile: each names its project before its branch.
    setProjects(2);
    await eventually(() => expect(s.frame()).toContain("shop · develop"));
    expect(s.frame()).toContain("shop · main");
  } finally {
    await s.dispose();
  }
});
