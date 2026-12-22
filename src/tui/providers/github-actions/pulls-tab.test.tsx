import { expect, mock, test } from "bun:test";
import { createSignal, Show } from "solid-js";
import type { DiffTarget } from "../../../core/git/types";
import type { GitHubPullRequest } from "../../../core/github/types";
import { deferred, makeNavRef } from "../../../testing/fixtures";
import { testRender } from "../../../testing/render";
import { rgba, screenHelpers, withSetup } from "../../../testing/ui-harness";
import { settle, waitForFrame } from "../../../testing/wait";
import { HoverTipHost } from "../../components/hover-tip";
import { createThemeState, ThemeContext } from "../../context/theme";
import { createDetailMemory } from "../../hooks/detail-memory";
import { type GitHubDetailSource, githubPullsDetail } from "./detail-entry";
import type { PullFiles } from "./pulls-model";
import { PullRequestsTab } from "./pulls-tab";

const NOW = Date.now();
const SHA = "a".repeat(40);
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
const pull = (overrides: Partial<GitHubPullRequest> = {}): GitHubPullRequest => ({
  number: 124,
  state: "open",
  createdAt: ago(60),
  closedAt: null,
  title: "release: dev into main",
  url: "https://github.com/demo/shop/pull/124",
  draft: false,
  author: "ana-lima",
  headSha: SHA,
  headRef: "dev",
  baseRef: "main",
  baseSha: "c".repeat(40),
  updatedAt: ago(5),
  ...overrides,
});

async function mountPulls(
  opts: {
    pulls?: GitHubPullRequest[];
    closed?: GitHubPullRequest[];
    cursor?: number;
    height?: number;
    mouse?: boolean;
    withTips?: boolean;
    props?: Partial<Parameters<typeof PullRequestsTab>[0]>;
  } = {},
) {
  const theme = createThemeState();
  const [cursor, setCursor] = createSignal(opts.cursor ?? 0);
  const [focused, setFocused] = createSignal(true);
  const [pulls, setPulls] = createSignal(opts.pulls ?? [pull()]);
  const navRef = makeNavRef();
  const closed = opts.closed;
  const setup = await testRender(
    () => {
      const Body = () => (
        <box width={90} flexDirection="column">
          <PullRequestsTab
            sha={SHA}
            pullRequestsAt={pulls}
            closedPullRequestsAt={closed ? () => closed : undefined}
            navRef={navRef}
            mouseEnabled={opts.mouse}
            detailCursorIndex={cursor}
            detailFocused={focused}
            setDetailCursorAction={mock(() => {})}
            setDetailCursorIndex={setCursor}
            {...opts.props}
          />
        </box>
      );
      return (
        <ThemeContext.Provider value={theme}>
          {opts.withTips ? (
            <HoverTipHost>
              <Body />
            </HoverTipHost>
          ) : (
            <Body />
          )}
        </ThemeContext.Provider>
      );
    },
    {
      width: 94,
      height: opts.height ?? 10,
      ...(opts.mouse || opts.withTips ? { useMouse: true, enableMouseMovement: true } : {}),
    },
  );
  const s = screenHelpers(setup);
  await setup.renderOnce();
  return { ...setup, ...s, theme: theme.theme(), navRef, cursor, setCursor, setFocused, setPulls };
}

test("the tab lists the commit's open pull requests, one short row each: number, title, age; a draft muted", async () => {
  await withSetup(
    await mountPulls({
      pulls: [pull(), pull({ number: 125, title: "wip: dark mode", baseRef: "release/1.x", draft: true })],
    }),
    async t => {
      expect(t.normLines()).toEqual([
        "Reload commit",
        "total pull requests 2",
        "├─ ▸ PR #124 release: dev into main 5m ago ◀",
        "└─ ▸ PR #125 wip: dark mode 5m ago ◀",
      ]);
      expect(t.spanOf("PR #124")?.fg).toEqual(rgba(t.theme.foreground));
      expect(t.spanOf("PR #125")?.fg).toEqual(rgba(t.theme.foregroundMuted));
    },
  );
});

test("only a commit a pull request's branch points at has the tab", () => {
  const source = {
    getCommitData: () => null,
    fetchJobsForRun: async () => ({ jobs: [], error: null }),
    pullRequestsAt: (sha: string) => (sha === SHA ? [pull(), pull({ number: 125 })] : []),
  } as GitHubDetailSource;
  expect(githubPullsDetail.label(source, SHA)).toBe("Pull requests");
  expect(githubPullsDetail.label(source, "b".repeat(40))).toBeNull();
});

test("Enter opens a pull request: its branch, target and author, then its files from Git; Enter on a file opens its diff", async () => {
  const opened = mock((_target: DiffTarget) => {});
  const files: PullFiles = {
    mergeBase: "b".repeat(40),
    files: [
      { path: "src/api/metrics.ts", status: "A", additions: 40, deletions: 0 },
      { path: "README.md", status: "M", additions: 2, deletions: 1 },
    ],
  };
  const pending = deferred<null>();
  const loadFiles = mock(async (pr: GitHubPullRequest, onFetch: () => void) => {
    if (pr.number === 124) return files;
    onFetch();
    return pending.promise;
  });
  await withSetup(
    await mountPulls({
      pulls: [pull(), pull({ number: 125, baseRef: "release/1.x" })],
      cursor: 1,
      height: 14,
      props: { loadFiles, onOpenDiff: opened },
    }),
    async t => {
      const enterOn = async (index: number) => {
        t.setCursor(index);
        t.navRef.activateCurrentItem();
        await settle(t);
      };
      await enterOn(1);
      expect(loadFiles).toHaveBeenCalledTimes(1);
      expect(t.normLines().slice(2)).toEqual([
        "├─ ▾ PR #124 release: dev into main 5m ago ◀",
        "│ ├─ dev → main",
        "│ ├─ @ana-lima",
        "│ ├─ ▾ src/api/",
        "│ │ └─ metrics.ts A +40 -0",
        "│ └─ README.md M +2 -1",
        "└─ ▸ PR #125 release: dev into main 5m ago ◀",
      ]);
      await enterOn(4);
      expect(opened).toHaveBeenLastCalledWith({
        commitHash: SHA,
        filePath: "README.md",
        source: "range",
        status: "M",
        fileList: ["src/api/metrics.ts", "README.md"],
        statuses: ["A", "M"],
        fileIndex: 1,
        base: "b".repeat(40),
      });
      await enterOn(5);
      expect(t.normLines().slice(-1)).toEqual(["└─ fetching its commits…"]);
      pending.resolve(null);
      await settle(t);
      expect(t.normLines().slice(-3)).toEqual([
        "├─ dev → release/1.x",
        "├─ @ana-lima",
        "└─ Its commits couldn't be fetched. Reload commit tries again.",
      ]);
    },
  );
});

test("a branch too long for the tab is cut with …, not clipped", async () => {
  const headRef = `feature/${"checkout-".repeat(12)}end`;
  const loadFiles = mock(async () => ({ mergeBase: "b".repeat(40), files: [] }));
  await withSetup(
    await mountPulls({ pulls: [pull({ headRef })], cursor: 1, height: 12, props: { loadFiles } }),
    async t => {
      t.navRef.activateCurrentItem();
      await settle(t);
      const branch = t.rows().find(line => line.includes("feature/checkout-")) ?? "";
      expect(branch.trimEnd()).toEndWith("…");
      expect(branch.trimEnd().length).toBeLessThanOrEqual(90);
      expect(branch).not.toContain("→ main");
    },
  );
});

test("the graph previews a merge only for the pull request under the mouse or the cursor, none on Reload commit", async () => {
  const previews: unknown[] = [];
  await withSetup(
    await mountPulls({
      pulls: [pull(), pull({ number: 125, baseRef: "release/1.x", baseSha: "d".repeat(40) })],
      mouse: true,
      props: { onMergePreview: p => previews.push(p) },
    }),
    async t => {
      expect(previews.at(-1)).toBeNull();
      await t.mockMouse.moveTo(10, t.lineIndex("PR #124"));
      await t.renderOnce();
      expect(previews.at(-1)).toMatchObject({ head: SHA, baseRef: "main" });
      t.setCursor(2);
      await t.renderOnce();
      expect(previews.at(-1)).toMatchObject({ baseRef: "release/1.x" });
      t.setCursor(0);
      await t.mockMouse.moveTo(10, 9);
      await t.renderOnce();
      expect(previews.at(-1)).toBeNull();
      t.setCursor(2);
      await t.renderOnce();
      expect(previews.at(-1)).toEqual({ head: SHA, base: "d".repeat(40), baseRef: "release/1.x" });
      t.setFocused(false);
      await t.renderOnce();
      expect(previews.at(-1)).toBeNull();
    },
  );
  expect(previews.at(-1)).toBeNull();
});

test("merged and closed ones follow the open ones, muted, not selectable, with their end and mark; the legend says which", async () => {
  await withSetup(
    await mountPulls({
      closed: [
        pull({ number: 118, state: "merged", title: "fix(cart): round discounts", closedAt: ago(120) }),
        pull({ number: 117, state: "closed", title: "wip: a new checkout", closedAt: ago(300) }),
      ],
      props: { target: "118", targetColor: "#ff00ff" },
    }),
    async t => {
      expect(t.normLines().slice(1)).toEqual([
        "total pull requests 3",
        "├─ ▸ PR #124 release: dev into main 5m ago ◀",
        "├─ PR #118 fix(cart): round discounts 2h ago ✓",
        "└─ PR #117 wip: a new checkout 5h ago ○",
      ]);
      expect(t.spanOf("PR #118")?.fg).toEqual(rgba("#ff00ff"));
      expect(t.spanOf("PR #117")?.fg).toEqual(rgba(t.theme.foregroundMuted));
      expect(t.navRef.itemCount).toBe(2);
    },
  );
  const source = {
    getCommitData: () => null,
    fetchJobsForRun: async () => ({ jobs: [], error: null }),
    closedPullRequestsAt: () => [pull({ number: 118, state: "merged" })],
  } as GitHubDetailSource;
  expect(githubPullsDetail.label(source, SHA)).toBe("Pull requests");
  expect(githubPullsDetail.legend(source, SHA)?.map(([, label]) => label)).toEqual([
    "open",
    "draft",
    "merged",
    "closed",
  ]);
});

test("files Git hadn't (not fetched) are read again when the provider's data changes, quietly, until they are there", async () => {
  let fetched = false;
  const loadFiles = mock(async () =>
    fetched
      ? { mergeBase: "b".repeat(40), files: [{ path: "README.md", status: "M" as const, additions: 2, deletions: 1 }] }
      : null,
  );
  await withSetup(await mountPulls({ cursor: 1, height: 12, props: { loadFiles } }), async t => {
    t.navRef.activateCurrentItem();
    await settle(t);
    expect(t.frame()).toContain("couldn't be fetched");
    fetched = true;
    t.setPulls([pull()]);
    await settle(t);
    expect(loadFiles).toHaveBeenCalledTimes(2);
    expect(t.frame()).toContain("README.md");
  });
});

test("a change while files are read is not lost: a late 'not there' is read once more", async () => {
  const answers: ((files: PullFiles | null) => void)[] = [];
  const loadFiles = mock(() => new Promise<PullFiles | null>(resolve => answers.push(resolve)));
  await withSetup(await mountPulls({ cursor: 1, height: 12, props: { loadFiles } }), async t => {
    t.navRef.activateCurrentItem();
    await settle(t);
    expect(loadFiles).toHaveBeenCalledTimes(1);
    t.setPulls([pull()]);
    await settle(t);
    answers[0]?.(null);
    await settle(t);
    expect(loadFiles).toHaveBeenCalledTimes(2);
    answers[1]?.({
      mergeBase: "b".repeat(40),
      files: [{ path: "README.md", status: "M", additions: 2, deletions: 1 }],
    });
    await settle(t);
    expect(t.frame()).toContain("README.md");
  });
});

test("a pull request's mark says its state under the mouse, in the legend's words", async () => {
  await withSetup(
    await mountPulls({
      pulls: [pull({ draft: true })],
      closed: [pull({ number: 118, state: "merged", closedAt: ago(120) })],
      height: 12,
      withTips: true,
    }),
    async t => {
      const hover = async (mark: string, shows: string) => {
        const y = t.rows().findIndex(line => line.trimEnd().endsWith(mark));
        await t.mockMouse.moveTo(t.rows()[y]?.lastIndexOf(mark) ?? 0, y);
        // Its tooltip: on a slow runner a frame later.
        await waitForFrame(t, shows);
      };
      await hover("✓", "│ merged │");
      await hover("◀", "│ draft │");
    },
  );
});

test("the Dashboard's pull request has the cursor each time its tab gets the keyboard, not only the first", async () => {
  await withSetup(
    await mountPulls({ pulls: [pull(), pull({ number: 125, title: "wip: dark mode" })], props: { target: "125" } }),
    async t => {
      await t.renderOnce();
      // Reload commit, #124, #125: the count isn't a row to select.
      expect(t.cursor()).toBe(2);
      // Closed (Esc), and opened again: the dashboard puts the cursor at the top first, as it does.
      t.setFocused(false);
      t.setCursor(0);
      await t.renderOnce();
      t.setFocused(true);
      await t.renderOnce();
      expect(t.cursor()).toBe(2);
    },
  );
});

test("mounted again (the compact Dashboard's details after a file's diff), the cursor stays on the file it opened", async () => {
  const theme = createThemeState();
  const memory = createDetailMemory();
  const [cursor, setCursor] = createSignal(1);
  const [shown, setShown] = createSignal(true);
  const navRef = makeNavRef();
  const files: PullFiles = {
    mergeBase: "b".repeat(40),
    files: [
      { path: "src/api/metrics.ts", status: "A", additions: 40, deletions: 0 },
      { path: "README.md", status: "M", additions: 2, deletions: 1 },
    ],
  };
  const loadFiles = mock(async () => files);
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={theme}>
        <Show when={shown()}>
          <box width={90} flexDirection="column">
            <PullRequestsTab
              sha={SHA}
              pullRequestsAt={() => [pull()]}
              navRef={navRef}
              memory={memory}
              loadFiles={loadFiles}
              onOpenDiff={() => {}}
              detailCursorIndex={cursor}
              detailFocused={() => true}
              setDetailCursorAction={() => {}}
              setDetailCursorIndex={setCursor}
            />
          </box>
        </Show>
      </ThemeContext.Provider>
    ),
    { width: 94, height: 14 },
  );
  await withSetup({ ...setup, ...screenHelpers(setup) }, async t => {
    navRef.activateCurrentItem();
    await settle(t);
    // Reload commit, PR #124, src/api/, metrics.ts, README.md.
    setCursor(4);
    setShown(false);
    await settle(t);
    setShown(true);
    await settle(t);
    expect(cursor()).toBe(4);
    expect(t.normLines().slice(-1)).toEqual(["└─ README.md M +2 -1"]);
    expect(loadFiles).toHaveBeenCalledTimes(1);
  });
});
