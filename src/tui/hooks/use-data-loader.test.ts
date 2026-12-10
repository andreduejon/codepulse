import { expect, test } from "bun:test";
import { createRoot, createSignal } from "solid-js";
import type { GitPort } from "../../core/git/port";
import { deferred, makeCommit } from "../../testing/fixtures";
import { pause, waitFor } from "../../testing/wait";
import { createAppState } from "../context/state";
import { useDataLoader } from "./use-data-loader";

const commit = makeCommit({
  hash: "a".repeat(40),
  subject: "one",
  refs: [{ name: "main", type: "branch", isCurrent: true }],
});

function fakeGit(options: { fingerprint?: () => Promise<string | null>; slowLog?: () => Promise<void> } = {}) {
  let failures = 0;
  let state = "one";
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
      return options.fingerprint?.() ?? Promise.resolve(state);
    },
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
    change: () => {
      state = `${state}+`;
    },
  };
}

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
    const [path, setPath] = createSignal("/repo");
    const { state, actions } = createAppState(100, interval, 0);
    const loader = useDataLoader({ repoPath: path, git, state, actions });
    return { state, setPath, dispose, loader };
  });
}

test("an idle repository is left alone; a change is read once, and a failed read retries next tick", async () => {
  const { git, calls, change, failNext } = fakeGit();
  const app = mount(git);
  try {
    await idle(calls);
    const read = calls.logs;
    await pause(150);
    expect(calls.logs).toBe(read);
    change();
    await idle(calls);
    expect(calls.logs).toBe(read + 1);
    failNext();
    change();
    await idle(calls);
    expect(calls.logs).toBe(read + 3);
  } finally {
    app.dispose();
  }
});

test("late fingerprint after disposal starts no Git", async () => {
  const fp = deferred<string>();
  const { git, calls } = fakeGit({ fingerprint: () => fp.promise });
  const app = mount(git);
  await waitFor(() => calls.fingerprints > 0);
  const read = calls.logs;
  app.dispose();
  fp.resolve("changed");
  await pause(50);
  expect(calls.logs).toBe(read);
});

test("a quiet reload ends an in-flight mount load; switching repos keeps restored rows visible while reading", async () => {
  const held = deferred();
  let first = true;
  const { git } = fakeGit({
    slowLog: () => {
      if (!first) return Promise.resolve();
      first = false;
      return held.promise;
    },
  });
  const app = mount(git, 0);
  try {
    await waitFor(() => app.state.loading());
    await app.loader.loadData(undefined, undefined, true, true);
    held.resolve();
    await waitFor(() => !app.state.loading());
    expect(app.state.commits()).toHaveLength(1);
  } finally {
    app.dispose();
  }

  const gate = deferred();
  let reads = 0;
  const g2 = fakeGit({ slowLog: () => (++reads === 2 ? gate.promise : Promise.resolve()) });
  const app2 = mount(g2.git, 0);
  try {
    await waitFor(() => app2.state.graphRows().length > 0 && !app2.state.loading());
    app2.setPath("/other");
    await waitFor(() => reads === 2);
    expect(app2.state.loading()).toBe(false);
    expect(app2.state.graphRows().length).toBeGreaterThan(0);
    gate.resolve();
  } finally {
    app2.dispose();
  }
});
