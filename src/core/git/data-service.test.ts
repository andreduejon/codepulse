import { expect, mock, test } from "bun:test";
import { deferred, makeCommit } from "../../testing/fixtures";
import { createGitDataService } from "./data-service";
import type { GitPort } from "./port";
import type { Branch, Commit, GraphRow, TagInfo } from "./types";

const commit = (n: number, parents: number[] = [n + 1], refs: Commit["refs"] = []): Commit =>
  makeCommit({
    hash: String(n).padStart(40, "0"),
    shortHash: String(n).padStart(7, "0"),
    parents: parents.map(p => String(p).padStart(40, "0")),
    subject: `Commit ${n}`,
    refs,
  });

const history = [
  commit(1, [2], [{ name: "main", type: "branch", isCurrent: true }]),
  commit(2),
  commit(3),
  commit(4),
  commit(5, []),
];

function harness(pageSize = 3) {
  const app = {
    commits: [] as Commit[],
    rows: [] as GraphRow[],
    branches: [] as Branch[],
    tags: new Map<string, TagInfo>(),
    stashes: new Map<string, Commit[]>(),
    cursor: -1,
    remote: "",
    error: null as string | null,
    hasMore: true,
    fetching: false,
    rowsSet: 0,
    currentBranch: "",
  };
  let branches: Branch[] = [{ name: "main", isCurrent: true, isRemote: false, lastCommitHash: "" }];
  let remote = "git@example.com:o/r.git";
  let fetchFails = false;
  const git = {
    getCommits: mock(async (_r: string, o: { maxCount?: number; skip?: number } = {}) =>
      history.slice(o.skip ?? 0, (o.skip ?? 0) + (o.maxCount ?? history.length)),
    ),
    getBranches: async () => branches,
    getCurrentBranch: mock(async () => "main"),
    getRemoteUrl: async () => remote,
    getTagDetails: async () => new Map(),
    getStashList: async () => [],
    getWorkingTreeStatus: async () => null,
    getLastFetchTime: async () => null,
    fetchRemote: async () => (fetchFails ? { ok: false, error: "The remote could not be reached" } : { ok: true }),
    fastForwardBranches: async () => ({ moved: [], skipped: [] }),
  } as unknown as GitPort;
  const noop = () => {};
  const service = createGitDataService({
    git,
    repoPath: () => "/repo",
    state: {
      commits: () => app.commits,
      branches: () => app.branches,
      tagDetails: () => app.tags,
      stashByParent: () => app.stashes,
      cursorIndex: () => app.cursor,
      selectedCommit: () => app.rows[app.cursor]?.commit ?? null,
      viewingBranch: () => null,
      error: () => null,
      showAllBranches: () => true,
      maxCount: () => pageSize,
      fetching: () => app.fetching,
      hasMore: () => app.hasMore,
    },
    actions: {
      setCommits: v => {
        app.commits = v;
      },
      setGraphRows: v => {
        app.rows = v;
        app.rowsSet++;
      },
      setMaxGraphColumns: noop,
      setRepoPath: noop,
      setScrollTargetIndex: noop,
      noteWorkingTreeRead: noop,
      setLoading: noop,
      setLastFetchTime: noop,
      setHistoryError: noop,
      setBranches: v => {
        app.branches = v;
      },
      setCurrentBranch: v => {
        app.currentBranch = v;
      },
      setRemoteUrl: v => {
        app.remote = v;
      },
      setTagDetails: v => {
        app.tags = v;
      },
      setStashByParent: v => {
        app.stashes = v;
      },
      setCursorIndex: v => {
        app.cursor = v;
      },
      setError: v => {
        app.error = v;
      },
      setFetching: v => {
        app.fetching = v;
      },
      setHasMore: v => {
        app.hasMore = v;
      },
    },
    batch: fn => fn(),
  });
  return {
    app,
    git,
    service,
    remote: (u: string) => {
      remote = u;
    },
    failFetch: () => {
      fetchFails = true;
    },
    branches: (n: Branch[]) => {
      branches = n;
    },
  };
}

test("paging loads checked-out commit then remaining pages; quiet reload preserves rows; failed fetch keeps graph", async () => {
  const h = harness();
  await h.service.loadData();
  expect(h.app.commits.map(c => c.subject)).toEqual(["Commit 1", "Commit 2", "Commit 3"]);
  expect(h.app.cursor).toBe(0);
  expect(h.app.hasMore).toBe(true);
  const rows = h.app.rows;
  h.remote("git@example.com:o/renamed.git");
  await h.service.loadData(undefined, undefined, true, true);
  expect(h.app.rows).toBe(rows);
  expect(h.app.rowsSet).toBe(1);
  expect(h.app.remote).toBe("git@example.com:o/renamed.git");
  h.failFetch();
  await h.service.handleFetch();
  expect(h.app.error).toBe("The remote could not be reached");
  expect(h.app.rows).toBe(rows);
  expect(h.app.fetching).toBe(false);
  await h.service.loadMoreData();
  expect(h.app.commits.map(c => c.subject)).toEqual(["Commit 1", "Commit 2", "Commit 3", "Commit 4", "Commit 5"]);
  expect(h.app.hasMore).toBe(false);
});

test("derives checked-out branch from branch list without calling getCurrentBranch", async () => {
  const h = harness();
  const branch = (name: string, isCurrent: boolean): Branch => ({
    name,
    isCurrent,
    isRemote: false,
    lastCommitHash: "",
  });
  for (const [list, expected] of [
    [[branch("main", false), branch("feature", true)], "feature"],
    [[branch("main", false), branch("(HEAD detached at 1a2b3c4)", true)], "HEAD"],
    [[branch("(no branch, rebasing feature)", true)], "HEAD"],
    [[branch("(release)", true)], "(release)"],
    [[], ""],
  ] as const) {
    h.branches([...list]);
    await h.service.loadData(undefined, undefined, true, true);
    expect(h.app.currentBranch).toBe(expected);
  }
  expect(h.git.getCurrentBranch).not.toHaveBeenCalled();
});

test("a quiet reload preserves a cursor move made while Git was reading", async () => {
  const h = harness(5);
  await h.service.loadData();
  const gate = deferred();
  (h.git.getCommits as unknown as ReturnType<typeof mock>).mockImplementationOnce(async () => {
    await gate.promise;
    return history.slice(1, 5);
  });
  const reading = h.service.loadData(undefined, h.app.rows[0]?.commit.hash, true, true);
  h.app.cursor = 2;
  const selected = h.app.rows[2]?.commit.hash;
  gate.resolve();
  await reading;
  expect(h.app.rows[h.app.cursor]?.commit.hash).toBe(selected);
});
