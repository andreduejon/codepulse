/** The Git data service without Solid: the app's state is plain objects, Git is a fake. */
import { expect, mock, test } from "bun:test";
import { BANNER } from "../banner";
import { createGitDataService } from "./data-service";
import type { GitPort } from "./port";
import type { WorkingTreeStatus } from "./status";
import { type Branch, type Commit, type GraphRow, isUncommittedHash, type TagInfo } from "./types";

const commit = (n: number, parents: number[] = [n + 1], refs: Commit["refs"] = []): Commit => ({
  hash: String(n).padStart(40, "0"),
  shortHash: String(n).padStart(7, "0"),
  parents: parents.map(p => String(p).padStart(40, "0")),
  subject: `Commit ${n}`,
  body: "",
  author: "Author",
  authorEmail: "author@example.com",
  authorDate: "2026-01-01T00:00:00Z",
  committer: "Author",
  committerEmail: "author@example.com",
  commitDate: "2026-01-01T00:00:00Z",
  refs,
});

/** Five commits; the newest is `main`, checked out. */
const history = [
  commit(1, [2], [{ name: "main", type: "branch", isCurrent: true }]),
  commit(2),
  commit(3),
  commit(4),
  commit(5, []),
];

function harness(pageSize = 3, log: Commit[] = history) {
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
    workingTreeReads: 0,
    viewing: null as string | null,
  };
  /** What `git status` answers: a clean tree (null), changes, or a failure. */
  let status: WorkingTreeStatus | null | Error = null;
  let branches: Branch[] = [{ name: "main", isCurrent: true, isRemote: false, lastCommitHash: "" }];
  let remote = "git@example.com:o/r.git";
  let fetchFails = false;
  let stashes: Commit[] = [];
  const git = {
    // Copies, as Git gives new ones each time: a load marks its commits (a stash's badge).
    getCommits: mock(async (_repo: string, options: { maxCount?: number; skip?: number; branch?: string } = {}) => {
      if (options.branch && !branches.some(b => b.name === options.branch)) {
        throw new Error(`fatal: ambiguous argument '${options.branch}': unknown revision`);
      }
      return log
        .slice(options.skip ?? 0, (options.skip ?? 0) + (options.maxCount ?? log.length))
        .map(c => ({ ...c, refs: [...c.refs] }));
    }),
    getBranches: async () => branches,
    getCurrentBranch: mock(async () => "main"),
    getRemoteUrl: async () => remote,
    getTagDetails: async () => new Map(),
    getStashList: async () => stashes,
    getWorkingTreeStatus: mock(async () => {
      if (status instanceof Error) throw status;
      return status;
    }),
    getLastFetchTime: async () => null,
    fetchRemote: mock(async (_repo: string, _signal?: AbortSignal) =>
      fetchFails ? { ok: false, error: "The remote could not be reached" } : { ok: true },
    ),
    fastForwardBranches: async () => ({ moved: [], skipped: [] }),
  } as unknown as GitPort;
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
      viewingBranch: () => app.viewing,
      error: () => app.error,
      showAllBranches: () => true,
      maxCount: () => pageSize,
      fetching: () => app.fetching,
      hasMore: () => app.hasMore,
    },
    actions: {
      setCommits: commits => {
        app.commits = commits;
      },
      setGraphRows: rows => {
        app.rows = rows;
        app.rowsSet++;
      },
      setMaxGraphColumns: () => {},
      setBranches: branches => {
        app.branches = branches;
      },
      setCurrentBranch: branch => {
        app.currentBranch = branch;
      },
      setRepoPath: () => {},
      setRemoteUrl: url => {
        app.remote = url;
      },
      setTagDetails: tags => {
        app.tags = tags;
      },
      setStashByParent: map => {
        app.stashes = map;
      },
      setCursorIndex: index => {
        app.cursor = index;
      },
      setScrollTargetIndex: () => {},
      noteWorkingTreeRead: () => {
        app.workingTreeReads++;
      },
      setLoading: () => {},
      setError: error => {
        app.error = error;
      },
      setLastFetchTime: () => {},
      setFetching: fetching => {
        app.fetching = fetching;
      },
      setHasMore: hasMore => {
        app.hasMore = hasMore;
      },
      setHistoryError: () => {},
      setViewingBranch: branch => {
        app.viewing = branch;
      },
    },
    batch: fn => fn(),
  });
  return {
    app,
    git,
    service,
    remote: (url: string) => {
      remote = url;
    },
    failFetch: (fails = true) => {
      fetchFails = fails;
    },
    status: (next: WorkingTreeStatus | null | Error) => {
      status = next;
    },
    branches: (next: Branch[]) => {
      branches = next;
    },
    stashes: (next: Commit[]) => {
      stashes = next;
    },
  };
}

test("a load shows the first page with the checked-out commit selected, and pages bring the rest", async () => {
  const h = harness();
  await h.service.loadData();
  expect(h.app.commits.map(c => c.subject)).toEqual(["Commit 1", "Commit 2", "Commit 3"]);
  expect(h.app.cursor).toBe(0);
  expect(h.app.hasMore).toBe(true);
  await h.service.loadMoreData();
  expect(h.app.commits.map(c => c.subject)).toEqual(["Commit 1", "Commit 2", "Commit 3", "Commit 4", "Commit 5"]);
  expect(h.app.hasMore).toBe(false);
});

test("a quiet reload with the same commits keeps the rows and shows what changed beside them", async () => {
  const h = harness();
  await h.service.loadData();
  const rows = h.app.rows;
  h.remote("git@example.com:o/renamed.git");
  await h.service.loadData(undefined, undefined, true, true);
  expect(h.app.rows).toBe(rows);
  expect(h.app.rowsSet).toBe(1);
  expect(h.app.remote).toBe("git@example.com:o/renamed.git");
});

test("a fetch that fails says why and leaves the graph as it was", async () => {
  const h = harness();
  await h.service.loadData();
  const rows = h.app.rows;
  h.failFetch();
  await h.service.handleFetch();
  expect(h.app.error).toBe("The remote could not be reached");
  expect(h.app.rows).toBe(rows);
  expect(h.app.fetching).toBe(false);
});

test("the app quitting stops a fetch under way: dispose aborts its signal", async () => {
  const h = harness();
  const fetchRemote = h.git.fetchRemote as unknown as ReturnType<typeof mock>;
  let signal: AbortSignal | undefined;
  fetchRemote.mockImplementationOnce(
    (_repo: string, given?: AbortSignal) =>
      new Promise(done => {
        signal = given;
        given?.addEventListener("abort", () => done({ ok: false, error: "aborted" }));
      }),
  );
  const fetching = h.service.handleFetch();
  expect(signal?.aborted).toBe(false);
  h.service.dispose();
  expect(signal?.aborted).toBe(true);
  await fetching;
  // Stopped, not failed: nothing is shown.
  expect(h.app.error).toBeNull();
});

test("another repository stops the last one's fetch, and isn't shown as fetching", async () => {
  const h = harness();
  const fetchRemote = h.git.fetchRemote as unknown as ReturnType<typeof mock>;
  let signal: AbortSignal | undefined;
  fetchRemote.mockImplementationOnce((_repo: string, given?: AbortSignal) => {
    signal = given;
    return new Promise(() => {});
  });
  void h.service.handleFetch();
  expect(h.app.fetching).toBe(true);
  h.service.newRepository();
  expect(h.app.fetching).toBe(false);
  // Else back in it, `f` would start a second Git fetch beside it in the same repository.
  expect(signal?.aborted).toBe(true);
});

test("a fetch during a page of older history fetches: the page stops and the fetch's reload brings it", async () => {
  const h = harness();
  await h.service.loadData();
  const getCommits = h.git.getCommits as unknown as ReturnType<typeof mock>;
  let pageSignal: AbortSignal | undefined;
  getCommits.mockImplementationOnce(
    (_repo: string, _options: unknown, given?: AbortSignal) =>
      new Promise((_done, fail) => {
        pageSignal = given;
        given?.addEventListener("abort", () => fail(new Error("aborted")));
      }),
  );
  const page = h.service.loadMoreData();
  expect(h.app.fetching).toBe(true);
  const fetching = h.service.handleFetch();
  expect(h.git.fetchRemote).toHaveBeenCalledTimes(1);
  expect(pageSignal?.aborted).toBe(true);
  await Promise.all([page, fetching]);
  expect(h.app.fetching).toBe(false);
});

test("after dispose, a load, a page or a fetch runs no Git", async () => {
  const h = harness();
  h.service.dispose();
  await h.service.loadData();
  await h.service.loadMoreData();
  await h.service.handleFetch();
  expect(h.git.getCommits).not.toHaveBeenCalled();
  expect(h.git.getWorkingTreeStatus).not.toHaveBeenCalled();
  expect(h.git.fetchRemote).not.toHaveBeenCalled();
});

test("a fetch that works takes away the last fetch's error, also with nothing new", async () => {
  const h = harness();
  await h.service.loadData();
  h.failFetch();
  await h.service.handleFetch();
  expect(h.app.error).toBe("The remote could not be reached");
  h.failFetch(false);
  await h.service.handleFetch();
  expect(h.app.error).toBeNull();
});

test("a stash based on a commit further back gets its badge once the page with that commit loads", async () => {
  const h = harness();
  const stash = { ...commit(90, [4]), refs: [] };
  h.stashes([stash]);
  await h.service.loadData();
  expect(h.app.stashes.size).toBe(0);
  await h.service.loadMoreData();
  expect([...h.app.stashes.keys()]).toEqual([commit(4).hash]);
  const based = h.app.commits.find(c => c.hash === commit(4).hash);
  expect(based?.refs.map(ref => ref.name)).toEqual(["stash (1)"]);
});

test("a load takes the checked-out branch from the branch list, so it asks Git once less", async () => {
  const h = harness();
  const branch = (name: string, isCurrent: boolean): Branch => ({
    name,
    isCurrent,
    isRemote: false,
    lastCommitHash: "",
  });
  h.branches([branch("main", false), branch("feature", true)]);
  await h.service.loadData();
  expect(h.app.currentBranch).toBe("feature");
  expect(h.git.getCurrentBranch).not.toHaveBeenCalled();
  // Detached, or mid-rebase: Git lists "(HEAD detached at …)" as current; codepulse calls it HEAD, as Git's rev-parse does.
  h.branches([branch("main", false), branch("(HEAD detached at 1a2b3c4)", true)]);
  await h.service.loadData(undefined, undefined, true, true);
  expect(h.app.currentBranch).toBe("HEAD");
  h.branches([branch("(no branch, rebasing feature)", true)]);
  await h.service.loadData(undefined, undefined, true, true);
  expect(h.app.currentBranch).toBe("HEAD");
  // A branch name may start with "(": only Git's own rows, which hold a space no branch name can, are detached.
  h.branches([branch("(release)", true)]);
  await h.service.loadData(undefined, undefined, true, true);
  expect(h.app.currentBranch).toBe("(release)");
  // An empty repository lists no branch.
  h.branches([]);
  await h.service.loadData(undefined, undefined, true, true);
  expect(h.app.currentBranch).toBe("");
});

test("a quiet reload keeps the commit selected when it ends: a move made while it read stays", async () => {
  const h = harness(5);
  await h.service.loadData();
  // The refresh begins with the first commit selected, and Git answers slowly.
  let answer!: () => void;
  const slow = new Promise<void>(resolve => (answer = resolve));
  (h.git.getCommits as unknown as ReturnType<typeof mock>).mockImplementationOnce(async () => {
    await slow;
    return history.slice(1, 5);
  });
  const reading = h.service.loadData(undefined, h.app.rows[0]?.commit.hash, true, true);
  // Meanwhile the user moves down two rows.
  h.app.cursor = 2;
  const selected = h.app.rows[2]?.commit.hash;
  answer();
  await reading;
  expect(h.app.rows[h.app.cursor]?.commit.hash).toBe(selected);
});

test("a refresh of the working tree alone adds or drops the uncommitted node, and reads no history", async () => {
  const h = harness();
  await h.service.loadData();
  const commitReads = (h.git.getCommits as ReturnType<typeof mock>).mock.calls.length;
  // An edit: the node shows above the checked-out commit, and the cursor stays on that commit.
  h.status({ staged: 0, unstaged: 1, untracked: 0 });
  expect(await h.service.refreshWorkTree()).toBe(true);
  expect(isUncommittedHash(h.app.commits[0].hash)).toBe(true);
  expect(h.app.rows[h.app.cursor].commit.subject).toBe("Commit 1");
  expect(h.app.workingTreeReads).toBe(1);
  // Another edit: the same node, the same rows; the selected node's files are read again (workingTreeReads).
  const rows = h.app.rows;
  expect(await h.service.refreshWorkTree()).toBe(true);
  expect(h.app.rows).toBe(rows);
  expect(h.app.workingTreeReads).toBe(2);
  // Committed or reverted: the node goes.
  h.status(null);
  expect(await h.service.refreshWorkTree()).toBe(true);
  expect(h.app.commits.some(c => isUncommittedHash(c.hash))).toBe(false);
  expect((h.git.getCommits as ReturnType<typeof mock>).mock.calls.length).toBe(commitReads);
});

test("a working tree refresh whose status fails says so, and the next that reads clears it", async () => {
  const h = harness();
  await h.service.loadData();
  h.status(new Error("fatal: index file corrupt"));
  expect(await h.service.refreshWorkTree()).toBe(false);
  expect(h.app.error).toBe(BANNER.git.statusFailed);
  h.status(null);
  expect(await h.service.refreshWorkTree()).toBe(true);
  expect(h.app.error).toBeNull();
});

test("a working tree refresh before anything is shown reads everything", async () => {
  const h = harness();
  expect(await h.service.refreshWorkTree()).toBe(true);
  expect(h.app.commits.map(c => c.subject)).toEqual(["Commit 1", "Commit 2", "Commit 3"]);
});

test("before the first commit, changes show as the Uncommitted node alone, selected", async () => {
  const h = harness(3, []);
  h.branches([]);
  h.status({ staged: 1, unstaged: 0, untracked: 1 });
  await h.service.loadData();
  expect(h.app.commits.map(c => isUncommittedHash(c.hash))).toEqual([true]);
  expect(h.app.commits[0]?.parents).toEqual([]);
  expect(h.app.cursor).toBe(0);
  // Cleaned up again: it goes, and comes back with the next change, through the working tree's refresh too.
  h.status(null);
  await h.service.loadData();
  expect(h.app.commits).toEqual([]);
  h.status({ staged: 0, unstaged: 0, untracked: 1 });
  await h.service.refreshWorkTree();
  expect(h.app.commits.map(c => isUncommittedHash(c.hash))).toEqual([true]);
});

test("on a branch made with checkout --orphan, the Uncommitted node shows above the other branches' history", async () => {
  const h = harness(
    3,
    history.map(c => ({ ...c, refs: c.refs.map(ref => ({ ...ref, isCurrent: false })) })),
  );
  h.branches([{ name: "main", isCurrent: false, isRemote: false, lastCommitHash: "" }]);
  h.status({ staged: 2, unstaged: 0, untracked: 0 });
  await h.service.loadData();
  expect(isUncommittedHash(h.app.commits[0]?.hash ?? "")).toBe(true);
  expect(h.app.commits[0]?.parents).toEqual([]);
  // HEAD isn't further back: no wider pages were read looking for it.
  expect((h.git.getCommits as ReturnType<typeof mock>).mock.calls.length).toBe(1);
});

test("a page read after the history changed outside codepulse shows each commit once and leaves none out", async () => {
  const scroll = async (x: ReturnType<typeof harness>) => {
    for (let pages = 0; pages < 5 && x.app.hasMore; pages++) await x.service.loadMoreData();
  };
  // A commit made in another terminal before the next page: the page would repeat Commit 3.
  const log = history.slice(1).map(c => ({ ...c }));
  log[0] = commit(2, [3], [{ name: "main", type: "branch", isCurrent: true }]);
  const h = harness(2, log);
  await h.service.loadData();
  log[0] = commit(2);
  log.unshift(commit(1, [2], [{ name: "main", type: "branch", isCurrent: true }]));
  await scroll(h);
  expect(h.app.commits.map(c => c.subject)).toEqual(["Commit 1", "Commit 2", "Commit 3", "Commit 4", "Commit 5"]);

  // A commit taken back (`git reset --hard HEAD~1`): the page would leave Commit 4 out.
  const shrinking = [...history];
  const s = harness(3, shrinking);
  await s.service.loadData();
  shrinking.splice(0, 2, commit(2, [3], [{ name: "main", type: "branch", isCurrent: true }]));
  await scroll(s);
  expect(s.app.commits.map(c => c.subject)).toEqual(["Commit 2", "Commit 3", "Commit 4", "Commit 5"]);
});

test("a refresh that moves HEAD with a change left reads the selected Uncommitted row's files again", async () => {
  const log = [...history];
  const h = harness(3, log);
  h.status({ staged: 0, unstaged: 2, untracked: 0 });
  await h.service.loadData();
  h.app.cursor = 0;
  expect(isUncommittedHash(h.app.rows[0]?.commit.hash ?? "")).toBe(true);
  const reads = h.app.workingTreeReads;
  // One of the two files committed in another terminal: HEAD moves, the other file is still changed.
  log.splice(0, 1, commit(0, [1], [{ name: "main", type: "branch", isCurrent: true }]), commit(1, [2]));
  await h.service.loadData(undefined, undefined, true, true);
  expect(isUncommittedHash(h.app.rows[h.app.cursor]?.commit.hash ?? "")).toBe(true);
  expect(h.app.commits[0]?.parents).toEqual([commit(0).hash]);
  expect(h.app.workingTreeReads).toBe(reads + 1);
});

test("a branch viewed on its own and deleted outside codepulse gives way to the usual graph, with no error", async () => {
  const h = harness();
  const branch = (name: string, isCurrent = false): Branch => ({
    name,
    isCurrent,
    isRemote: false,
    lastCommitHash: "",
  });
  h.branches([branch("main", true), branch("feature")]);
  h.app.viewing = "feature";
  await h.service.loadData();
  expect(h.app.rows.length).toBe(3);
  // `git branch -D feature` in another terminal, then a refresh.
  h.branches([branch("main", true)]);
  await h.service.loadData(undefined, undefined, true, true);
  expect(h.app.viewing).toBeNull();
  expect(h.app.error).toBeNull();
  const getCommits = h.git.getCommits as unknown as ReturnType<typeof mock>;
  expect(getCommits.mock.calls.at(-1)?.[1]).toMatchObject({ branch: undefined, all: true });
});

test("a branch viewed on its own whose log fails for another reason keeps the view and says so", async () => {
  const h = harness();
  h.app.viewing = "main";
  const getCommits = h.git.getCommits as unknown as ReturnType<typeof mock>;
  getCommits.mockImplementationOnce(async () => {
    throw new Error("fatal: bad object");
  });
  await h.service.loadData();
  expect(h.app.viewing).toBe("main");
  expect(h.app.error).toBe(BANNER.git.logFailed);
});

test("a quiet refresh at the end of history leaves no more history to read", async () => {
  const h = harness();
  await h.service.loadData();
  await h.service.loadMoreData();
  expect(h.app.hasMore).toBe(false);
  await h.service.loadData(undefined, h.app.rows[4]?.commit.hash, true, true);
  expect(h.app.hasMore).toBe(false);
  // A commit made since: the history read again as deep stops one short of the end, and the end is further.
  const log = [...history];
  const s = harness(3, log);
  await s.service.loadData();
  await s.service.loadMoreData();
  log.unshift(commit(0, [1], [{ name: "main", type: "branch", isCurrent: true }]));
  await s.service.loadData(undefined, undefined, true, true);
  expect(s.app.hasMore).toBe(true);
});

/** Git's next answer waits for `answer()`; `signal` is what it was given. */
function slowNextRead(h: ReturnType<typeof harness>) {
  const getCommits = h.git.getCommits as unknown as ReturnType<typeof mock>;
  const real = getCommits.getMockImplementation() as (...args: unknown[]) => Promise<Commit[]>;
  const read = { signal: undefined as AbortSignal | undefined, answer: () => {} };
  getCommits.mockImplementationOnce((...args: unknown[]) => {
    read.signal = args[2] as AbortSignal;
    const gate = new Promise<void>(done => (read.answer = done));
    return new Promise<Commit[]>((done, fail) => {
      read.signal?.addEventListener("abort", () => fail(new Error("aborted")));
      void gate.then(() => done(real(...args)));
    });
  });
  return read;
}

test("a page read ahead shows as the page read when asked: the same commits, no second read, nothing moved", async () => {
  const slow = harness(2);
  await slow.service.loadData();
  await slow.service.loadMoreData();
  const h = harness(2);
  await h.service.loadData();
  h.app.cursor = 1;
  const rows = h.app.rows;
  h.service.readAhead();
  h.service.readAhead();
  const getCommits = h.git.getCommits as unknown as ReturnType<typeof mock>;
  const reads = getCommits.mock.calls.length;
  await Promise.resolve();
  // Read, not shown: the rows wait for the graph to ask.
  expect(h.app.rows).toBe(rows);
  await h.service.loadMoreData();
  expect(h.app.commits).toEqual(slow.app.commits);
  expect(h.app.cursor).toBe(1);
  // The page landing read the one after it, and nothing else.
  expect(getCommits.mock.calls.length).toBe(reads + 1);
  expect(getCommits.mock.calls.at(-1)?.[1]).toMatchObject({ skip: 3, maxCount: 3 });
  await h.service.loadMoreData();
  expect(h.app.commits.map(c => c.subject)).toEqual(history.map(c => c.subject));
  expect(getCommits.mock.calls.length).toBe(reads + 1);
});

test("at the end before the page read ahead is in, the graph shows it loading until it lands", async () => {
  const h = harness();
  await h.service.loadData();
  const read = slowNextRead(h);
  h.service.readAhead();
  const page = h.service.loadMoreData();
  expect(h.app.fetching).toBe(true);
  read.answer();
  await page;
  expect(h.app.fetching).toBe(false);
  expect(h.app.commits.length).toBe(5);
  expect((h.git.getCommits as unknown as ReturnType<typeof mock>).mock.calls.length).toBe(2);
});

test("a page read ahead stops with a reload, another repository or the app quitting, and never shows", async () => {
  const stops = [
    (h: ReturnType<typeof harness>) => void h.service.loadData(undefined, undefined, true, true),
    (h: ReturnType<typeof harness>) => h.service.newRepository(),
    (h: ReturnType<typeof harness>) => h.service.dispose(),
  ];
  for (const stop of stops) {
    const h = harness();
    await h.service.loadData();
    const read = slowNextRead(h);
    h.service.readAhead();
    stop(h);
    expect(read.signal?.aborted).toBe(true);
  }
  // A branch viewed on its own: the page read for the usual view isn't taken, its own is read.
  const h = harness();
  await h.service.loadData();
  h.service.readAhead();
  h.app.viewing = "main";
  await h.service.loadData();
  const getCommits = h.git.getCommits as unknown as ReturnType<typeof mock>;
  const reads = getCommits.mock.calls.length;
  await h.service.loadMoreData();
  expect(getCommits.mock.calls[reads]?.[1]).toMatchObject({ branch: "main", all: false });
});

test("a page read ahead that failed is read again when asked", async () => {
  const h = harness();
  await h.service.loadData();
  const getCommits = h.git.getCommits as unknown as ReturnType<typeof mock>;
  getCommits.mockImplementationOnce(async () => {
    throw new Error("fatal: unable to read");
  });
  h.service.readAhead();
  await Promise.resolve();
  await Promise.resolve();
  await h.service.loadMoreData();
  expect(h.app.commits.length).toBe(5);
});
