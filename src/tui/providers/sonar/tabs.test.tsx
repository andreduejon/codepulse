import { expect, mock, spyOn, test } from "bun:test";
import { useKeyboard } from "@opentui/solid";
import { createSignal, type JSX } from "solid-js";
import type { SonarService } from "../../../core/sonar/service";
import type { SonarAnalysis, SonarCommitData, SonarIssue, SonarIssues } from "../../../core/sonar/types";
import { deferred, makeNavRef } from "../../../testing/fixtures";
import { testRender } from "../../../testing/render";
import { screenHelpers, withSetup } from "../../../testing/ui-harness";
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
type IssuesResult = Awaited<ReturnType<SonarService["fetchIssues"]>>;
const issuesOf = (...list: SonarIssue[]): IssuesResult => ({
  kind: "issues",
  issues: { issues: list, total: list.length } satisfies SonarIssues,
});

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
  const navRef = makeNavRef();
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
  const s = screenHelpers(setup, 20);
  await s.flush();
  return {
    ...setup,
    ...app,
    ...s,
    navRef,
    setSha,
    setLoading,
    copies,
    dispose: async () => {
      try {
        await setup.dispose();
      } finally {
        clipboardSpy.mockRestore();
      }
    },
  };
}

const issuesTab = (
  data: (sha: string) => SonarCommitData | null,
  fetchIssues: SonarService["fetchIssues"],
  fetchCommitData: (sha: string, force?: boolean) => Promise<void> = async () => {},
) =>
  render(props => (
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

test("Reload commit is busy until branches and newest issues finish; duplicate Enter is ignored; empty severities skipped", async () => {
  const data = { sha: SHA, analyses: [analysis("an-1")], queued: [] };
  const reloaded = deferred<void>();
  const fetchCommitData = mock((_sha: string, _force?: boolean) => reloaded.promise);
  const fetchIssues = mock(async (_a: SonarAnalysis, _s?: AbortSignal, _f?: boolean) => issuesOf(issue("i1", "high")));
  await withSetup(await issuesTab(() => data, fetchIssues, fetchCommitData), async s => {
    await eventually(() => expect(s.frame()).toContain("i1 message"));
    expect(s.navRef.itemCount).toBe(6);
    expect(s.frame()).toContain("BLOCKER");
    s.actions.setDetailCursorIndex(0);
    await s.key("RETURN");
    await eventually(() => expect(s.frame()).toContain("fetching analyses…"));
    await s.key("RETURN");
    expect(fetchCommitData).toHaveBeenCalledTimes(1);
    reloaded.resolve();
    await eventually(() => expect(fetchIssues.mock.calls.some(c => c[2] === true)).toBe(true));
    await eventually(() => expect(s.frame()).not.toContain("fetching analyses…"));
  });
});

test("issues arriving after switching commit stay out; unknown issues say so; another commit while reloading is not busy", async () => {
  const data = (sha: string) => (sha === SHA ? { sha: SHA, analyses: [analysis("an-1")], queued: [] } : null);
  const slow = deferred<IssuesResult>();
  await withSetup(await issuesTab(data, () => slow.promise), async s => {
    await eventually(() => expect(s.frame()).toContain("fetching issues…"));
    s.setSha(OTHER);
    await s.flush();
    slow.resolve(issuesOf(issue("i1", "high")));
    await s.flush();
    expect(s.frame()).not.toContain("Copy issues as JSON");
    expect(s.frame()).not.toContain("i1 message");
    expect(s.frame()).toContain("Load commit");
  });

  await withSetup(
    await issuesTab(
      () => ({ sha: SHA, analyses: [analysis("an-1")], queued: [] }),
      async () => ({ kind: "unknown" }),
    ),
    async s => {
      await eventually(() => expect(s.frame()).toContain("Its issues aren't read yet. Reload commit reads them."));
      expect(s.frame()).not.toContain("fetching issues…");
    },
  );

  const reloaded = deferred<void>();
  const fetchIssues = mock(async (_a: SonarAnalysis, _s?: AbortSignal, _f?: boolean) => issuesOf(issue("i1", "high")));
  await withSetup(
    await issuesTab(
      sha => ({ sha, analyses: [{ ...analysis(sha === SHA ? "an-1" : "an-9"), sha }], queued: [] }),
      fetchIssues,
      () => reloaded.promise,
    ),
    async s => {
      await eventually(() => expect(s.frame()).toContain("i1 message"));
      s.actions.setDetailCursorIndex(0);
      await s.key("RETURN");
      await eventually(() => expect(s.frame()).toContain("fetching analyses…"));
      s.setSha(OTHER);
      await s.flush();
      expect(s.frame()).not.toContain("fetching analyses…");
      reloaded.resolve();
      await s.flush();
      expect(fetchIssues.mock.calls.some(c => c[2] === true)).toBe(false);
    },
  );
});

test("when the controls show above it once issues arrive, the cursor stays on its row", async () => {
  const data = { sha: SHA, analyses: [analysis("an-1"), analysis("an-2", "42_shop:api", "api")], queued: [] };
  const slow = deferred<IssuesResult>();
  await withSetup(
    await issuesTab(
      () => data,
      () => slow.promise,
    ),
    async s => {
      await eventually(() => expect(s.navRef.itemCount).toBe(3));
      s.actions.setDetailCursorIndex(2);
      await s.flush();
      slow.resolve(issuesOf(issue("i1", "high")));
      await eventually(() => expect(s.frame()).toContain("Copy issues as JSON"));
      expect(s.navRef.itemRefs[s.state.detailCursorIndex()]?.screenY).toBe(s.lineIndex("api · main"));
    },
  );
});

test("Dashboard analysis target focuses once; queued scan and earlier analysis expand collapsed ancestors", async () => {
  const one = analysis("an-1");
  const [data, setData] = createSignal<SonarCommitData>({ sha: SHA, analyses: [one], queued: [] });
  await withSetup(
    await render(props => (
      <SonarQualityGateTab
        sha={props.sha}
        getCommitData={data}
        fetchCommitData={async () => {}}
        loading={props.loading}
        navRef={props.navRef}
        target="an-1"
        targetColor="#ff0000"
        {...props.cursor}
      />
    )),
    async s => {
      await eventually(() => expect(s.state.detailCursorIndex()).toBe(2));
      await s.key("ARROW_DOWN");
      await s.key("RETURN");
      expect(s.frame()).toContain("▸ Conditions");
      expect(s.state.detailCursorIndex()).toBe(3);
      setData({ sha: SHA, analyses: [{ ...one }], queued: [] });
      await s.flush();
      expect(s.state.detailCursorIndex()).toBe(3);
    },
  );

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
  const multi = { sha: SHA, analyses: [newest, earlier], queued: [scan] };
  const memory = <T,>(_k: string, init: () => T) => {
    const v = init() as { toggled?: Set<string> };
    v.toggled = new Set(["an-2"]);
    return v as T;
  };
  const [target, setTarget] = createSignal("task-1");
  await withSetup(
    await render(props => (
      <SonarQualityGateTab
        sha={props.sha}
        getCommitData={() => multi}
        fetchCommitData={async () => {}}
        loading={props.loading}
        navRef={props.navRef}
        memory={memory}
        target={target()}
        {...props.cursor}
      />
    )),
    async s => {
      await eventually(() => expect(s.state.detailCursorIndex()).toBe(2));
      setTarget("an-1");
      await eventually(() => expect(s.frame()).toContain("Earlier analyses of this commit"));
      const line = s.lineIndex("Earlier analyses of this commit");
      expect(line).toBeGreaterThan(0);
      await eventually(() => expect(s.navRef.itemRefs[s.state.detailCursorIndex()]?.screenY).toBe(line + 1));
    },
  );
});

test("Reload commit's row is busy until its fetch is done and muted when Sonar is unavailable", async () => {
  const data = { sha: SHA, analyses: [analysis("an-1")], queued: [] };
  const waiting = deferred<void>();
  const [unavailable, setUnavailable] = createSignal<string | null>(null);
  await withSetup(
    await render(props => (
      <SonarQualityGateTab
        sha={props.sha}
        getCommitData={() => data}
        fetchCommitData={() => waiting.promise}
        loading={props.loading}
        unavailableReason={unavailable()}
        navRef={props.navRef}
        {...props.cursor}
      />
    )),
    async s => {
      s.actions.setDetailCursorIndex(0);
      await s.key("RETURN");
      await eventually(() => expect(s.frame()).toContain("fetching analyses…"));
      waiting.resolve();
      await eventually(() => expect(s.frame()).not.toContain("fetching analyses…"));
      const stops = s.navRef.itemCount;
      setUnavailable("Sonar unavailable. Missing SONAR_TOKEN.");
      await s.flush();
      expect(s.frame()).toContain("Reload commit");
      await eventually(() => expect(s.navRef.itemCount).toBe(stops - 1));
    },
  );
});

test("the Quality tab shows queued/running scans, branch names, copyable build, earlier analyses, and multi-project prefix", async () => {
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
  await withSetup(
    await render(props => (
      <SonarQualityGateTab
        sha={props.sha}
        getCommitData={() => data}
        fetchCommitData={async () => {}}
        projectCount={projects}
        loading={props.loading}
        navRef={props.navRef}
        {...props.cursor}
      />
    )),
    async s => {
      expect(s.line("total analyses")).toMatch(/total analyses\s+2\s*$/);
      expect(s.line("develop")).toMatch(/├─ develop\s+queued .* ●/);
      expect(s.line("running")).toMatch(/├─ main\s+running .* ●/);
      expect(s.frame()).not.toContain("shop ·");
      expect(s.spanOf("queued", "●")?.fg).not.toEqual(s.spanOf("running", "●")?.fg);
      expect(s.line("Build")).toContain("Build jenkins-shop-main-46");
      s.actions.setDetailCursorIndex(5);
      await s.flush();
      expect(s.state.detailCursorAction()).toBe("copy");
      await s.key("RETURN");
      expect(s.copies).toHaveBeenCalledWith("jenkins-shop-main-46", "an-2:build");
      const earlierNode = s.lineIndex("Earlier analyses of this commit");
      expect(earlierNode).toBeGreaterThan(0);
      s.actions.setDetailCursorIndex(s.navRef.itemRefs.findIndex(ref => ref?.screenY === earlierNode));
      await s.flush();
      await s.key("RETURN");
      await eventually(() => expect(s.frame()).toContain("jenkins-shop-main-45"));
      setProjects(2);
      await eventually(() => expect(s.frame()).toContain("shop · develop"));
      expect(s.frame()).toContain("shop · main");
    },
  );
});
