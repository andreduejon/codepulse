/** Git's auto refresh, gated: what it reads when, with a fake Git and a short interval. */
import { expect, test } from "bun:test";
import { createRoot } from "solid-js";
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
  const calls = { logs: 0, fingerprints: 0, watches: 0 };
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
    getWorkingTreeStatus: async () => null,
    getLastFetchTime: async () => null,
    repoFingerprint: () => {
      calls.fingerprints++;
      return options.fingerprint?.() ?? Promise.resolve("same");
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
  };
}

function mount(git: GitPort, interval = 20) {
  return createRoot(dispose => {
    const { state, actions } = createAppState(100, interval, 0);
    const loader = useDataLoader({ repoPath: () => "/repo", git, state, actions });
    return { state, dispose, loader };
  });
}

test("an idle repository is read once, then left alone; a refresh that failed is read again next time", async () => {
  // The first auto refresh fails (Git busy): the next one reads again instead of taking the repository as read.
  const { git, calls } = fakeGit({ failLogs: 0 });
  const app = mount(git);
  try {
    // Until the watch is set up every tick reads the working tree; once it is, the next tick reads (its start counts as
    // a change), then nothing more.
    await waitFor(() => calls.watches > 0);
    const watched = calls.logs;
    await waitFor(() => calls.logs > watched);
    const read = calls.logs;
    // Before checking that nothing more is read: several ticks of 20 ms.
    await pause(150);
    expect(calls.logs).toBe(read);
    expect(calls.fingerprints).toBeGreaterThan(2);
  } finally {
    app.dispose();
  }
  const failing = fakeGit();
  const again = mount(failing.git);
  try {
    await waitFor(() => failing.calls.watches > 0);
    // The read right after the watch starts fails (Git busy): the next tick reads again, then nothing more.
    failing.failNext();
    const watched = failing.calls.logs;
    await waitFor(() => failing.calls.logs >= watched + 2);
    const read = failing.calls.logs;
    await pause(150);
    expect(failing.calls.logs).toBe(read);
  } finally {
    again.dispose();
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
