/** Git's auto refresh, gated: what it reads when, with a fake Git and a short interval. */
import { expect, test } from "bun:test";
import { createRoot, createSignal } from "solid-js";
import type { GitPort } from "../../core/git/port";
import type { Commit } from "../../core/git/types";
import { pause, waitFor } from "../../testing/wait";
import { createAppState } from "../context/state";
import { useDataLoader } from "./use-data-loader";

const commit: Commit = {
  hash: "a".repeat(40),
  shortHash: "aaaaaaa",
  parents: [],
  subject: "one",
  body: "",
  author: "T",
  authorEmail: "t@example.test",
  authorDate: "2026-01-01T00:00:00Z",
  committer: "T",
  committerEmail: "t@example.test",
  commitDate: "2026-01-01T00:00:00Z",
  refs: [{ name: "main", type: "branch", isCurrent: true }],
};

function fakeGit(
  options: { failLogs?: number; fingerprint?: () => Promise<string | null>; slowLog?: () => Promise<void> } = {},
) {
  let failures = options.failLogs ?? 0;
  /** What Git keeps about the repository, as the fingerprint says it: a commit or a fetch changes it. */
  let state = "one";
  const calls = { logs: 0, fingerprints: 0, watches: 0, statuses: 0 };
  const git = {
    getCommits: async () => {
      calls.logs++;
      await options.slowLog?.();
      if (failures > 0) {
        failures--;
        throw new Error("fatal: unable to read");
      }
      return [commit];
    },
    getBranches: async () => [],
    getCurrentBranch: async () => "main",
    getTagDetails: async () => new Map(),
    getStashList: async () => [],
    getRemoteUrl: async () => "",
    getWorkingTreeStatus: async () => {
      calls.statuses++;
      return null;
    },
    getLastFetchTime: async () => null,
    repoFingerprint: () => {
      calls.fingerprints++;
      return options.fingerprint?.() ?? Promise.resolve(state);
    },
    // Watched (once set up, a moment after mounting), and nothing in the working tree changes.
    watchWorkTree: () => {
      calls.watches++;
      return { stop: () => {}, watching: () => true };
    },
  } as unknown as GitPort;
  return {
    git,
    calls,
    failNext: () => {
      failures = 1;
    },
    /** Something changed in the repository (a commit). */
    change: () => {
      state = `${state}+`;
    },
  };
}

/**
 * Until the loader is idle: watched, and several fingerprint checks in a row without a read (what was due is read).
 * Waited for, not timed: a slow runner reads the first ticks later.
 */
async function idle(calls: { logs: number; fingerprints: number; watches: number }) {
  let logs = calls.logs;
  let checks = calls.fingerprints;
  await waitFor(() => {
    if (calls.watches === 0 || calls.logs !== logs) {
      logs = calls.logs;
      checks = calls.fingerprints;
      return false;
    }
    return calls.fingerprints >= checks + 3;
  });
}

function mount(git: GitPort, interval = 20) {
  return createRoot(dispose => {
    const { state, actions } = createAppState(100, interval, 0);
    const loader = useDataLoader({ repoPath: () => "/repo", git, state, actions });
    return { state, dispose, loader };
  });
}

test("an idle repository is left alone; a change is read once, and a read that failed is read again next time", async () => {
  const { git, calls, change, failNext } = fakeGit();
  const app = mount(git);
  try {
    // Watched and read: then ticks go by without reading.
    await idle(calls);
    const read = calls.logs;
    // Before checking that nothing more is read: several ticks of 20 ms.
    await pause(150);
    expect(calls.logs).toBe(read);
    // A commit: read once.
    change();
    await idle(calls);
    expect(calls.logs).toBe(read + 1);
    // Another, and that read fails (Git busy): the next tick reads again, then nothing more.
    failNext();
    change();
    await idle(calls);
    expect(calls.logs).toBe(read + 3);
  } finally {
    app.dispose();
  }
});

test("a fingerprint that answers after the app closed starts no Git", async () => {
  let answer: (value: string) => void = () => {};
  const { git, calls } = fakeGit({ fingerprint: () => new Promise(resolve => (answer = resolve)) });
  const app = mount(git);
  await waitFor(() => calls.fingerprints > 0);
  const read = calls.logs;
  app.dispose();
  answer("changed");
  // Before checking that nothing was read.
  await pause(50);
  expect(calls.logs).toBe(read);
});

test("a quiet reload that takes over a shown one ends its loading: the graph doesn't stay hidden", async () => {
  let release: () => void = () => {};
  const held = new Promise<void>(resolve => (release = resolve));
  let first = true;
  const { git } = fakeGit({
    // The load on mount takes long (a large repository); the quiet one after it doesn't.
    slowLog: () => {
      if (!first) return Promise.resolve();
      first = false;
      return held;
    },
  });
  const app = mount(git, 0);
  try {
    await waitFor(() => app.state.loading());
    await app.loader.loadData(undefined, undefined, true, true);
    release();
    await waitFor(() => !app.state.loading());
    expect(app.state.commits()).toHaveLength(1);
  } finally {
    app.dispose();
  }
});

test("a repository shown before comes back with its graph on screen while it is read again, not blank", async () => {
  let release: () => void = () => {};
  let reads = 0;
  const { git } = fakeGit({
    // The read after the switch takes long: the restored graph must show meanwhile.
    slowLog: () => (++reads === 2 ? new Promise<void>(resolve => (release = resolve)) : Promise.resolve()),
  });
  const app = createRoot(dispose => {
    const [path, setPath] = createSignal("/repo");
    const { state, actions } = createAppState(100, 0, 0);
    useDataLoader({ repoPath: path, git, state, actions });
    return { state, setPath, dispose };
  });
  try {
    await waitFor(() => app.state.graphRows().length > 0 && !app.state.loading());
    // As repo-session.ts restores a snapshot: the rows are there, nothing loading, then the path moves.
    app.setPath("/other");
    await waitFor(() => reads === 2);
    expect(app.state.loading()).toBe(false);
    expect(app.state.graphRows().length).toBeGreaterThan(0);
    release();
  } finally {
    app.dispose();
  }
});

test("back in a repository whose Git folders are as its last read left them, only its working tree is read", async () => {
  const { git, calls, change } = fakeGit();
  const app = createRoot(dispose => {
    const [path, setPath] = createSignal("/repo");
    const { state, actions } = createAppState(100, 0, 0);
    useDataLoader({ repoPath: path, git, state, actions });
    return { state, actions, setPath, dispose };
  });
  const tip = { name: "main", isCurrent: true, isRemote: false, lastCommitHash: commit.hash };
  /** As repo-session.ts shows a repository again: its graph, its branches marked; then what is read. */
  const back = async (path: string) => {
    app.actions.setBranches([{ ...tip, restored: true }]);
    const before = { ...calls };
    app.setPath(path);
    await waitFor(() => calls.statuses > before.statuses && calls.fingerprints >= before.fingerprints + 2);
    return calls.logs - before.logs;
  };
  try {
    await waitFor(() => app.state.graphRows().length > 0 && !app.state.loading());
    // The first time back in each, read in full: what Git kept was not known yet.
    expect(await back("/other")).toBe(1);
    expect(await back("/repo")).toBe(1);
    // Then the working tree alone, and the branches are Git's again (Snyk no longer waits for them).
    expect(await back("/other")).toBe(0);
    expect(app.state.branches()).toEqual([tip]);
    // A commit while away: in full.
    change();
    expect(await back("/repo")).toBe(1);
    // Its graph read last in another view (a branch viewed, that view gone on the switch, as clearTransient does): in
    // full. One read in the view shown: its working tree alone.
    app.actions.setViewingBranch("feature");
    expect(await back("/other")).toBe(1);
    app.actions.setViewingBranch(null);
    expect(await back("/repo")).toBe(0);
    expect(await back("/other")).toBe(1);
  } finally {
    app.dispose();
  }
});
