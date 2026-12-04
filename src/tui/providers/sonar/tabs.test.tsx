/** Sonar's Quality and Issues tabs rendered: Reload's busy state, the cursor, and what arrives late or for another commit. */
import { expect, mock, spyOn, test } from "bun:test";
import { useKeyboard } from "@opentui/solid";
import { createSignal, type JSX } from "solid-js";
import type { SonarService } from "../../../core/sonar/service";
import type { SonarAnalysis, SonarCommitData, SonarIssue, SonarIssues } from "../../../core/sonar/types";
import { testRender } from "../../../testing/render";
import { eventually } from "../../../testing/wait";
import type { DetailNavRef } from "../../components/detail-types";
import { createAppState } from "../../context/state";
import { createThemeState, ThemeContext } from "../../context/theme";
import { handleDetailKey } from "../../hooks/handle-detail-keys";
import * as clipboard from "../../hooks/use-clipboard";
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
  const clipboardSpy = spyOn(clipboard, "useClipboard").mockImplementation(() => ({
    copiedId: () => null,
    copyToClipboard: () => {},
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
  return { ...setup, ...app, navRef, flush, frame, key, setSha, setLoading, dispose };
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
  const data = { sha: SHA, analyses: [one], queued: [] };
  const s = await render(props => (
    <SonarQualityGateTab
      sha={props.sha}
      getCommitData={() => data}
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
    s.setLoading(true);
    s.setLoading(false);
    await s.flush();
    expect(s.state.detailCursorIndex()).toBe(3);
  } finally {
    await s.dispose();
  }
});
