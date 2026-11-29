import { expect, mock, test } from "bun:test";
import { RGBA } from "@opentui/core";
import { testRender } from "@opentui/solid";
import { createSignal } from "solid-js";
import type { DiffTarget } from "../../../core/git/types";
import type { GitHubPullRequest } from "../../../core/github/types";
import type { DetailNavRef } from "../../components/detail-types";
import { HoverTipHost } from "../../components/hover-tip";
import { createThemeState, ThemeContext } from "../../context/theme";
import { type GitHubDetailSource, githubPullsDetail } from "./detail-entry";
import { type PullFiles, PullRequestsTab } from "./pulls-tab";

// One now for the file: pull requests made a millisecond apart would otherwise sort by that millisecond.
const NOW = Date.now();

const SHA = "a".repeat(40);

const pull = (overrides: Partial<GitHubPullRequest> = {}): GitHubPullRequest => ({
  number: 124,
  state: "open",
  createdAt: new Date(NOW - 60 * 60_000).toISOString(),
  closedAt: null,
  title: "release: dev into main",
  url: "https://github.com/demo/shop/pull/124",
  draft: false,
  author: "ana-lima",
  headSha: SHA,
  headRef: "dev",
  baseRef: "main",
  baseSha: "c".repeat(40),
  updatedAt: new Date(NOW - 5 * 60_000).toISOString(),
  ...overrides,
});

test("the tab lists the commit's open pull requests, one short row each: number, title, age; a draft muted", async () => {
  const theme = createThemeState();
  const [cursor, setCursor] = createSignal(0);
  const pulls = [pull(), pull({ number: 125, title: "wip: dark mode", baseRef: "release/1.x", draft: true })];
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={theme}>
        <box width={90} flexDirection="column">
          <PullRequestsTab
            sha={SHA}
            pullRequestsAt={() => pulls}
            detailCursorIndex={cursor}
            detailFocused={() => true}
            setDetailCursorAction={mock(() => {})}
            setDetailCursorIndex={setCursor}
          />
        </box>
      </ThemeContext.Provider>
    ),
    { width: 94, height: 10 },
  );
  try {
    await setup.renderOnce();
    const frame = setup.captureCharFrame();
    const lines = frame
      .split("\n")
      .map(line => line.replace(/\s+/g, " ").trim())
      .filter(Boolean);
    expect(lines).toEqual([
      "Reload commit",
      "total pull requests 2",
      "├─ ▸ PR #124 release: dev into main 5m ago ◀",
      "└─ ▸ PR #125 wip: dark mode 5m ago ◀",
    ]);
    const fgOf = (text: string) => {
      const y = frame.split("\n").findIndex(line => line.includes(text));
      return setup.captureSpans().lines[y]?.spans.find(span => span.text.includes(text))?.fg;
    };
    expect(fgOf("PR #124")).toEqual(RGBA.fromHex(theme.theme().foreground));
    expect(fgOf("PR #125")).toEqual(RGBA.fromHex(theme.theme().foregroundMuted));
  } finally {
    setup.renderer.destroy();
  }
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
  const theme = createThemeState();
  const [cursor, setCursor] = createSignal(1);
  const opened = mock((_target: DiffTarget) => {});
  const files: PullFiles = {
    mergeBase: "b".repeat(40),
    files: [
      { path: "src/api/metrics.ts", status: "A", additions: 40, deletions: 0 },
      { path: "README.md", status: "M", additions: 2, deletions: 1 },
    ],
  };
  const pulls = [pull(), pull({ number: 125, baseRef: "release/1.x" })];
  let fetchDone = () => {};
  const loadFiles = mock(async (pr: GitHubPullRequest, onFetch: () => void) => {
    if (pr.number === 124) return files;
    // Git hasn't its commits: they are fetched first, and still not there.
    onFetch();
    return new Promise<null>(resolve => (fetchDone = () => resolve(null)));
  });
  const navRef: DetailNavRef = {
    itemCount: 0,
    itemRefs: [],
    activateCurrentItem: () => false,
    lastJumpFrom: null,
    pendingJumpDirection: null,
    scrollToFile: () => {},
  };
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={theme}>
        <box width={90} flexDirection="column">
          <PullRequestsTab
            sha={SHA}
            pullRequestsAt={() => pulls}
            loadFiles={loadFiles}
            onOpenDiff={opened}
            navRef={navRef}
            detailCursorIndex={cursor}
            detailFocused={() => true}
            setDetailCursorAction={mock(() => {})}
            setDetailCursorIndex={setCursor}
          />
        </box>
      </ThemeContext.Provider>
    ),
    { width: 94, height: 14 },
  );
  const lines = () =>
    setup
      .captureCharFrame()
      .split("\n")
      .map(line => line.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .slice(2);
  const enterOn = async (index: number) => {
    setCursor(index);
    navRef.activateCurrentItem();
    for (let i = 0; i < 4; i++) {
      await Bun.sleep(0);
      await setup.renderOnce();
    }
  };
  try {
    // Reload commit is the first stop, PR #124 the second.
    await enterOn(1);
    expect(loadFiles).toHaveBeenCalledTimes(1);
    expect(lines()).toEqual([
      "├─ ▾ PR #124 release: dev into main 5m ago ◀",
      "│ ├─ dev → main",
      "│ ├─ @ana-lima",
      "│ ├─ ▾ src/api/",
      "│ │ └─ metrics.ts A +40 -0",
      "│ └─ README.md M +2 -1",
      "└─ ▸ PR #125 release: dev into main 5m ago ◀",
    ]);
    // Enter on a file: its diff, from where the branch left the target to its head, between the PR's files.
    await enterOn(4);
    expect(opened).toHaveBeenLastCalledWith({
      commitHash: SHA,
      filePath: "README.md",
      source: "range",
      status: "M",
      fileList: ["src/api/metrics.ts", "README.md"],
      fileIndex: 1,
      base: "b".repeat(40),
    });
    // Git hasn't the other one's commits: fetching them, then what if they still aren't there.
    await enterOn(5);
    expect(lines().slice(-1)).toEqual(["└─ fetching its commits..."]);
    fetchDone();
    for (let i = 0; i < 4; i++) {
      await Bun.sleep(0);
      await setup.renderOnce();
    }
    expect(lines().slice(-3)).toEqual([
      "├─ dev → release/1.x",
      "├─ @ana-lima",
      "└─ Its commits couldn't be fetched. Reload commit tries again.",
    ]);
  } finally {
    setup.renderer.destroy();
  }
});

test("the graph previews a merge only for the pull request under the mouse or the cursor, none on Reload commit", async () => {
  const [cursor, setCursor] = createSignal(0);
  const [focused, setFocused] = createSignal(true);
  const previews: unknown[] = [];
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <box width={90} flexDirection="column">
          <PullRequestsTab
            sha={SHA}
            pullRequestsAt={() => [pull(), pull({ number: 125, baseRef: "release/1.x", baseSha: "d".repeat(40) })]}
            onMergePreview={preview => previews.push(preview)}
            mouseEnabled
            detailCursorIndex={cursor}
            detailFocused={focused}
            setDetailCursorAction={mock(() => {})}
            setDetailCursorIndex={setCursor}
          />
        </box>
      </ThemeContext.Provider>
    ),
    { width: 94, height: 10, useMouse: true },
  );
  try {
    await setup.renderOnce();
    expect(previews.at(-1)).toBeNull();
    // The mouse over a pull request, the keyboard anywhere: that one.
    const y = setup
      .captureCharFrame()
      .split("\n")
      .findIndex(line => line.includes("PR #124"));
    await setup.mockMouse.moveTo(10, y);
    await setup.renderOnce();
    expect(previews.at(-1)).toMatchObject({ head: SHA, baseRef: "main" });
    // The keys move on while the mouse stays: the cursor's.
    setCursor(2);
    await setup.renderOnce();
    expect(previews.at(-1)).toMatchObject({ baseRef: "release/1.x" });
    setCursor(0);
    await setup.mockMouse.moveTo(10, 9);
    await setup.renderOnce();
    expect(previews.at(-1)).toBeNull();
    setCursor(2);
    await setup.renderOnce();
    expect(previews.at(-1)).toEqual({ head: SHA, base: "d".repeat(40), baseRef: "release/1.x" });
    // The keyboard back in the graph: the details' cursor selects nothing.
    setFocused(false);
    await setup.renderOnce();
    expect(previews.at(-1)).toBeNull();
  } finally {
    setup.renderer.destroy();
  }
  // Closing the tab clears it.
  expect(previews.at(-1)).toBeNull();
});

test("merged and closed ones follow the open ones, muted, not selectable, with their end and mark; the legend says which", async () => {
  const theme = createThemeState();
  const [cursor, setCursor] = createSignal(0);
  const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
  const navRef: DetailNavRef = {
    itemCount: 0,
    itemRefs: [],
    activateCurrentItem: () => false,
    lastJumpFrom: null,
    pendingJumpDirection: null,
    scrollToFile: () => {},
  };
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={theme}>
        <box width={90} flexDirection="column">
          <PullRequestsTab
            sha={SHA}
            pullRequestsAt={() => [pull()]}
            closedPullRequestsAt={() => [
              pull({ number: 118, state: "merged", title: "fix(cart): round discounts", closedAt: ago(120) }),
              pull({ number: 117, state: "closed", title: "wip: a new checkout", closedAt: ago(300) }),
            ]}
            target="118"
            targetColor="#ff00ff"
            navRef={navRef}
            detailCursorIndex={cursor}
            detailFocused={() => true}
            setDetailCursorAction={mock(() => {})}
            setDetailCursorIndex={setCursor}
          />
        </box>
      </ThemeContext.Provider>
    ),
    { width: 94, height: 10 },
  );
  try {
    await setup.renderOnce();
    const frame = setup.captureCharFrame();
    expect(
      frame
        .split("\n")
        .map(line => line.replace(/\s+/g, " ").trim())
        .filter(Boolean)
        .slice(1),
    ).toEqual([
      "total pull requests 3",
      "├─ ▸ PR #124 release: dev into main 5m ago ◀",
      "├─ PR #118 fix(cart): round discounts 2h ago ✓",
      "└─ PR #117 wip: a new checkout 5h ago ○",
    ]);
    const fgOf = (text: string) => {
      const y = frame.split("\n").findIndex(line => line.includes(text));
      return setup.captureSpans().lines[y]?.spans.find(span => span.text.includes(text))?.fg;
    };
    // The Dashboard's merged one in its colour; the closed one muted.
    expect(fgOf("PR #118")).toEqual(RGBA.fromHex("#ff00ff"));
    expect(fgOf("PR #117")).toEqual(RGBA.fromHex(theme.theme().foregroundMuted));
    // Neither is a cursor stop: Reload commit and PR #124 only.
    expect(navRef.itemCount).toBe(2);
  } finally {
    setup.renderer.destroy();
  }
  const source = {
    getCommitData: () => null,
    fetchJobsForRun: async () => ({ jobs: [], error: null }),
    closedPullRequestsAt: () => [pull({ number: 118, state: "merged" as const })],
  } as GitHubDetailSource;
  // A commit only a merged one pointed at has the tab too, and its legend.
  expect(githubPullsDetail.label(source, SHA)).toBe("Pull requests");
  expect(githubPullsDetail.legend(source, SHA)?.map(([, label]) => label)).toEqual([
    "open",
    "draft",
    "merged",
    "closed",
  ]);
});

test("files Git hadn't (not fetched) are read again when the provider's data changes, quietly, until they are there", async () => {
  const [cursor, setCursor] = createSignal(1);
  const [pulls, setPulls] = createSignal([pull()]);
  let fetched = false;
  const loadFiles = mock(async () =>
    fetched
      ? { mergeBase: "b".repeat(40), files: [{ path: "README.md", status: "M" as const, additions: 2, deletions: 1 }] }
      : null,
  );
  const navRef: DetailNavRef = {
    itemCount: 0,
    itemRefs: [],
    activateCurrentItem: () => false,
    lastJumpFrom: null,
    pendingJumpDirection: null,
    scrollToFile: () => {},
  };
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <box width={90} flexDirection="column">
          <PullRequestsTab
            sha={SHA}
            pullRequestsAt={pulls}
            loadFiles={loadFiles}
            navRef={navRef}
            detailCursorIndex={cursor}
            detailFocused={() => true}
            setDetailCursorAction={mock(() => {})}
            setDetailCursorIndex={setCursor}
          />
        </box>
      </ThemeContext.Provider>
    ),
    { width: 94, height: 12 },
  );
  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      await Bun.sleep(0);
      await setup.renderOnce();
    }
  };
  try {
    navRef.activateCurrentItem();
    await settle();
    expect(setup.captureCharFrame()).toContain("couldn't be fetched");
    // Fetched since (online again); the next Reload commit or refresh brings new data.
    fetched = true;
    setPulls([pull()]);
    await settle();
    expect(loadFiles).toHaveBeenCalledTimes(2);
    expect(setup.captureCharFrame()).toContain("README.md");
  } finally {
    setup.renderer.destroy();
  }
});

test("a change while files are read is not lost: a late 'not there' is read once more", async () => {
  const [cursor, setCursor] = createSignal(1);
  const [pulls, setPulls] = createSignal([pull()]);
  const answers: ((files: PullFiles | null) => void)[] = [];
  const loadFiles = mock(() => new Promise<PullFiles | null>(resolve => answers.push(resolve)));
  const navRef: DetailNavRef = {
    itemCount: 0,
    itemRefs: [],
    activateCurrentItem: () => false,
    lastJumpFrom: null,
    pendingJumpDirection: null,
    scrollToFile: () => {},
  };
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <box width={90} flexDirection="column">
          <PullRequestsTab
            sha={SHA}
            pullRequestsAt={pulls}
            loadFiles={loadFiles}
            navRef={navRef}
            detailCursorIndex={cursor}
            detailFocused={() => true}
            setDetailCursorAction={mock(() => {})}
            setDetailCursorIndex={setCursor}
          />
        </box>
      </ThemeContext.Provider>
    ),
    { width: 94, height: 12 },
  );
  const settle = async () => {
    for (let i = 0; i < 4; i++) {
      await Bun.sleep(0);
      await setup.renderOnce();
    }
  };
  try {
    navRef.activateCurrentItem();
    await settle();
    expect(loadFiles).toHaveBeenCalledTimes(1);
    // The commits arrive (a refresh) while the first read, which started before them, is still on its way.
    setPulls([pull()]);
    await settle();
    answers[0]?.(null);
    await settle();
    expect(loadFiles).toHaveBeenCalledTimes(2);
    answers[1]?.({
      mergeBase: "b".repeat(40),
      files: [{ path: "README.md", status: "M", additions: 2, deletions: 1 }],
    });
    await settle();
    expect(setup.captureCharFrame()).toContain("README.md");
  } finally {
    setup.renderer.destroy();
  }
});

test("a pull request's mark says its state under the mouse, in the legend's words", async () => {
  const [cursor, setCursor] = createSignal(0);
  const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
  const navRef: DetailNavRef = {
    itemCount: 0,
    itemRefs: [],
    activateCurrentItem: () => false,
    lastJumpFrom: null,
    pendingJumpDirection: null,
    scrollToFile: () => {},
  };
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <HoverTipHost>
          <box width={90} flexDirection="column">
            <PullRequestsTab
              sha={SHA}
              pullRequestsAt={() => [pull({ draft: true })]}
              closedPullRequestsAt={() => [pull({ number: 118, state: "merged", closedAt: ago(120) })]}
              navRef={navRef}
              detailCursorIndex={cursor}
              detailFocused={() => true}
              setDetailCursorAction={mock(() => {})}
              setDetailCursorIndex={setCursor}
            />
          </box>
        </HoverTipHost>
      </ThemeContext.Provider>
    ),
    { width: 94, height: 12, useMouse: true, enableMouseMovement: true },
  );
  const hover = async (mark: string) => {
    const lines = setup.captureCharFrame().split("\n");
    const y = lines.findIndex(line => line.trimEnd().endsWith(mark));
    await setup.mockMouse.moveTo(lines[y]?.lastIndexOf(mark) ?? 0, y);
    await setup.renderOnce();
    return setup.captureCharFrame();
  };
  try {
    await setup.renderOnce();
    expect(await hover("✓")).toContain("│ merged │");
    expect(await hover("◀")).toContain("│ draft │");
  } finally {
    setup.renderer.destroy();
  }
});
