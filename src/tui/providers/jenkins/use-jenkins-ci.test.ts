import { afterEach, expect, spyOn, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRoot } from "solid-js";
import { closeProviderCaches } from "../../../adapters/cache/sha-sqlite-cache";
import { jenkinsAdapters } from "../../../adapters/jenkins/adapters";
import * as api from "../../../adapters/jenkins/api";
import { JenkinsCache } from "../../../adapters/jenkins/cache";
import type { Commit } from "../../../core/git/types";
import { JENKINS_BANNER } from "../../../core/jenkins/banner";
import type { JenkinsRun } from "../../../core/jenkins/types";
import * as monotonic from "../../../core/monotonic";
import type { ProviderFailure } from "../../../core/provider-failure";
import { deferred, makeGraphChain, makeJenkinsJob, makeJenkinsRun } from "../../../testing/fixtures";
import { removeFolder } from "../../../testing/remove-folder";
import { settle, waitFor } from "../../../testing/wait";
import { tabNoticeFor } from "../../app/app-tab-notice";
import { createAppState } from "../../context/state";
import { useJenkinsCI } from "./use-jenkins-ci";

const SHA = "c".repeat(40);
const TOKEN_ENV = "CODEPULSE_TEST_JENKINS_TOKEN";
const JOB_URL = "https://jenkins.example.com/job/app/";

const run = (overrides: Partial<JenkinsRun> = {}): JenkinsRun =>
  makeJenkinsRun({
    id: `${JOB_URL}#1`,
    name: "app",
    headSha: SHA,
    startedAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:01:00Z",
    url: `${JOB_URL}1/`,
    jobLabel: "app",
    jobUrl: JOB_URL,
    ...overrides,
  });

const result = (data: JenkinsRun[], error: string | null = null, failure?: ProviderFailure) => ({
  data,
  error,
  failure,
  jobUrls: [JOB_URL],
  discoveryComplete: true,
  discoveryTruncated: false,
  branchJobs: { shown: 1, total: 1 },
  lastBuilds: new Map([[JOB_URL, data.length]]),
});

const cleanup: Array<() => void | Promise<void>> = [];
afterEach(async () => {
  for (const finish of cleanup.splice(0).reverse()) await finish();
});
const until = async (check: () => boolean) => {
  await waitFor(check);
  await settle();
};
const withClockOffset = async (ms: number, fn: () => Promise<void>) => {
  const clock = spyOn(monotonic, "monotonicNow").mockReturnValue(monotonic.monotonicNow() + ms);
  try {
    await fn();
  } finally {
    clock.mockRestore();
  }
};

async function mountJenkins(
  options: {
    fetchDepth?: 10 | 20 | 50;
    older?: string[];
    seed?: (root: string) => Promise<void>;
    refs?: Commit["refs"];
    truncated?: boolean;
  } = {},
) {
  const original = process.env[TOKEN_ENV];
  process.env[TOKEN_ENV] = "test-token";
  cleanup.push(() => {
    if (original === undefined) delete process.env[TOKEN_ENV];
    else process.env[TOKEN_ENV] = original;
  });
  const root = await mkdtemp(join(tmpdir(), "codepulse-jenkins-hook-"));
  cleanup.push(() => removeFolder(root, () => closeProviderCaches()));
  await options.seed?.(root);
  const answer = options.truncated
    ? { ...result([run()]), discoveryComplete: false, discoveryTruncated: true, branchJobs: { shown: 25, total: 61 } }
    : result([run()]);
  const graph = spyOn(api, "fetchJenkinsGraphDataForSHAs").mockResolvedValue(answer);
  const full = spyOn(api, "fetchJenkinsDataForSHAs").mockResolvedValue(answer);
  cleanup.push(() => {
    graph.mockRestore();
    full.mockRestore();
  });
  let mounted!: {
    state: ReturnType<typeof createAppState>["state"];
    actions: ReturnType<typeof createAppState>["actions"];
    jenkins: ReturnType<typeof useJenkinsCI>;
  };
  createRoot(dispose => {
    cleanup.push(dispose);
    const { state, actions } = createAppState();
    actions.setRepoPath("/repo/jenkins-hook");
    actions.setActiveProviderView("jenkins");
    actions.setGraphRows(makeGraphChain([SHA, ...(options.older ?? [])], options.refs));
    const jenkins = useJenkinsCI({
      state,
      actions,
      adapters: jenkinsAdapters(root),
      config: {
        enabled: true,
        username: "user",
        tokenEnvVar: TOKEN_ENV,
        autoRefreshSeconds: 0,
        ...(options.fetchDepth && { fetchDepth: options.fetchDepth }),
        jobs: [{ url: JOB_URL }],
      },
    });
    mounted = { state, actions, jenkins };
  });
  return { ...mounted, graph, full, root };
}

test("over the branch-job limit, the graph's branches are asked for first and the notice gives the counts", async () => {
  const { state, graph, full } = await mountJenkins({
    truncated: true,
    refs: [
      { name: "feature/refunds", type: "branch", isCurrent: true },
      { name: "origin/release/2.4", type: "remote", isCurrent: false },
    ],
  });
  await until(() => graph.mock.calls.length + full.mock.calls.length > 0);
  await until(() => state.providerStatusFor("jenkins").kind === "warning");
  const call = [...graph.mock.calls, ...full.mock.calls][0];
  expect([...(call?.[4]?.preferredBranches ?? [])].sort()).toEqual(["feature/refunds", "release/2.4"]);
  const status = state.providerStatusFor("jenkins");
  expect(status).toEqual({
    kind: "warning",
    message:
      "Jenkins branch jobs · 25 of 61 read. Branches in the graph come first. Builds on the other 36 do not show.",
  });
  expect(tabNoticeFor({ view: "jenkins", source: "Jenkins", status, providerNotice: null })).toMatchObject({
    kind: "warning",
    title: "Branch jobs · 25 of 61 read",
    detail: ["Branches in the graph come first. Builds on the other 36 do not show."],
  });
});

test("over the branch-job limit, the finished builds that were read are still cached, like GitHub's and OpenShift's", async () => {
  const { state, jenkins, root } = await mountJenkins({ truncated: true });
  await jenkins.refresh();
  await until(() => state.providerStatusFor("jenkins").kind === "warning");
  const cached = await new JenkinsCache({ root, maxEntries: 200 }).read("/repo/jenkins-hook", SHA, { touch: false });
  expect(cached?.runs.map(r => r.id)).toEqual([`${JOB_URL}#1`]);
});

test("manual refresh re-queries the whole graph window even when no build is running", async () => {
  const { jenkins, graph } = await mountJenkins();
  await jenkins.refresh();
  await settle();
  const calls = graph.mock.calls.length;
  expect(calls).toBeGreaterThan(0);
  await jenkins.refresh();
  await until(() => graph.mock.calls.length > calls);
  expect(graph.mock.calls.length).toBe(calls + 1);
  expect(graph.mock.calls.at(-1)?.[3]).toContain(SHA);
});

test("a per-commit reload reports its error instead of finishing silently", async () => {
  const { jenkins, state, full } = await mountJenkins();
  await jenkins.refresh();
  await settle();
  full.mockResolvedValueOnce(result([], JENKINS_BANNER.fetchFailed));
  await jenkins.fetchCommitDataForSHA(SHA, true);
  expect(state.providerStatusFor("jenkins")).toEqual({ kind: "error", message: JENKINS_BANNER.fetchFailed });
  await jenkins.fetchCommitDataForSHA(SHA, true);
  expect(state.providerStatusFor("jenkins").kind).not.toBe("error");
});

test("the footer activity says fetching only while a Jenkins fetch runs", async () => {
  const { jenkins, state, graph } = await mountJenkins();
  await jenkins.refresh();
  await settle();
  const activity = () => state.providers.get("jenkins")?.activity?.() ?? null;
  expect(activity()).toBeNull();
  const gate = deferred<ReturnType<typeof result>>();
  graph.mockImplementationOnce(() => gate.promise);
  const pending = jenkins.refresh();
  await until(() => activity() === "fetching");
  expect(activity()).toBe("fetching");
  gate.resolve(result([run()]));
  await pending;
  await until(() => activity() === null);
  expect(activity()).toBeNull();
});

test("after a 401, entering the view again stays frozen; only Reload retries", async () => {
  const { jenkins, state, actions, graph } = await mountJenkins();
  const running = spyOn(api, "fetchJenkinsRunsForBuilds").mockResolvedValue({ data: [], gone: [], error: null });
  cleanup.push(() => running.mockRestore());
  graph.mockResolvedValue(result([run({ status: "running", conclusion: null })], JENKINS_BANNER.authFailed, "auth"));
  await jenkins.refresh();
  await settle();
  expect(state.providerStatusFor("jenkins")).toEqual({ kind: "error", message: JENKINS_BANNER.authFailed });
  const calls = graph.mock.calls.length;
  await withClockOffset(120_000, async () => {
    actions.setActiveProviderView("git");
    actions.setActiveProviderView("jenkins");
    await settle();
    expect(graph.mock.calls.length).toBe(calls);
    expect(running).not.toHaveBeenCalled();
    expect(await jenkins.fetchJobsForRun(run(), undefined)).toEqual({ jobs: [], error: JENKINS_BANNER.authFailed });
  });
  graph.mockResolvedValue(result([run()]));
  await jenkins.refresh();
  await until(() => graph.mock.calls.length > calls);
  expect(graph.mock.calls.length).toBeGreaterThan(calls);
});

test("stages of a finished build are cached only once every stage has finished", async () => {
  const { jenkins } = await mountJenkins();
  const job = (stageStatus: string) =>
    makeJenkinsJob({
      id: "j",
      name: "app",
      startedAt: null,
      completedAt: null,
      tests: null,
      steps: [
        {
          id: "s",
          name: "build",
          status: stageStatus,
          conclusion: stageStatus === "completed" ? "success" : null,
          startedAt: null,
          completedAt: null,
        },
      ],
    });
  const stages = spyOn(api, "fetchJenkinsRunJobs")
    .mockResolvedValueOnce({ jobs: [job("running")], error: null })
    .mockResolvedValue({ jobs: [job("completed")], error: null });
  cleanup.push(() => stages.mockRestore());
  await jenkins.fetchJobsForRun(run(), undefined);
  await jenkins.fetchJobsForRun(run(), undefined);
  expect(stages).toHaveBeenCalledTimes(2);
  await jenkins.fetchJobsForRun(run(), undefined);
  expect(stages).toHaveBeenCalledTimes(2);
});

test("a finished build whose test report could not be read is asked for again, then cached", async () => {
  const { jenkins } = await mountJenkins();
  const job = makeJenkinsJob({ id: "j", name: "app", conclusion: "unstable", startedAt: null, completedAt: null });
  const report = { passCount: 3, failCount: 1, skipCount: 0, failed: [] };
  const stages = spyOn(api, "fetchJenkinsRunJobs")
    .mockResolvedValueOnce({ jobs: [job], error: null })
    .mockResolvedValue({ jobs: [{ ...job, tests: report }], error: null });
  cleanup.push(() => stages.mockRestore());
  expect((await jenkins.fetchJobsForRun(run(), undefined)).jobs[0]?.tests).toBeUndefined();
  expect((await jenkins.fetchJobsForRun(run(), undefined)).jobs[0]?.tests).toEqual(report);
  await jenkins.fetchJobsForRun(run(), undefined);
  expect(stages).toHaveBeenCalledTimes(2);
});

test("a Reload queued behind a fetch of the same window still asks Jenkins again", async () => {
  const gate = deferred();
  const { jenkins, graph } = await mountJenkins();
  graph.mockImplementationOnce(async () => {
    await gate.promise;
    return result([run()]);
  });
  await until(() => graph.mock.calls.length === 1);
  const reload = jenkins.refresh();
  await settle();
  gate.resolve();
  await reload;
  await until(() => graph.mock.calls.length > 1);
  expect(graph.mock.calls.length).toBe(2);
  expect(graph.mock.calls[1]?.[3]).toContain(SHA);
});

test("loading shows every cached commit, also below the fetch depth, and asks Jenkins only for the depth", async () => {
  const newer = Array.from({ length: 9 }, (_, i) => String(i + 1).repeat(40));
  const older = "a".repeat(40);
  const { state, graph } = await mountJenkins({
    fetchDepth: 10,
    older: [...newer, older],
    seed: root =>
      new JenkinsCache({ root, maxEntries: 200 }).write("/repo/jenkins-hook", {
        sha: older,
        runs: [run({ id: `${JOB_URL}#2`, headSha: older, runNumber: 2, url: `${JOB_URL}2/` })],
      }),
  });
  await until(() => state.graphBadges().has(older));
  expect(state.graphBadges().has(older)).toBe(true);
  expect(graph.mock.calls.length).toBeGreaterThan(0);
  expect(graph.mock.calls.some(call => call[3].includes(older))).toBe(false);
});

test("on the dashboard, the refresh asks Jenkins about running builds again, as on the Jenkins tab", async () => {
  const { jenkins, actions, graph } = await mountJenkins();
  const running = spyOn(api, "fetchJenkinsRunsForBuilds").mockResolvedValue({ data: [run()], gone: [], error: null });
  cleanup.push(() => running.mockRestore());
  graph.mockResolvedValue(result([run({ status: "running", conclusion: null })]));
  await jenkins.refresh();
  await settle();
  expect(jenkins.getCommitData(SHA)?.runs[0]?.status).toBe("running");
  graph.mockResolvedValue(result([run()]));
  await withClockOffset(120_000, async () => {
    actions.setActiveProviderView("git");
    actions.setActiveProviderView("dashboard");
    await until(() => running.mock.calls.length > 0);
  });
  expect(running).toHaveBeenCalledTimes(1);
  expect(jenkins.getCommitData(SHA)?.runs[0]).toMatchObject({ status: "completed", conclusion: "success" });
});

test("automatic refresh finds a build that started after the first fetch, for a commit already asked about", async () => {
  const { jenkins, actions, graph } = await mountJenkins();
  graph.mockResolvedValue(result([]));
  await jenkins.refresh();
  await settle();
  expect(jenkins.getCommitData(SHA)?.runs ?? []).toEqual([]);
  graph.mockResolvedValue(result([run({ status: "running", conclusion: null })]));
  const calls = graph.mock.calls.length;
  await withClockOffset(120_000, async () => {
    actions.setActiveProviderView("git");
    actions.setActiveProviderView("dashboard");
    await until(() => graph.mock.calls.length > calls);
  });
  await until(() => (jenkins.getCommitData(SHA)?.runs.length ?? 0) > 0);
  expect(jenkins.getCommitData(SHA)?.runs[0]?.status).toBe("running");
  expect(graph.mock.calls.at(-1)?.[4]?.knownLastBuilds).toBeDefined();
});

test("commits Jenkins hasn't been asked about, and Reload, skip no job and discover the jobs again", async () => {
  const { jenkins, actions, graph } = await mountJenkins();
  graph.mockResolvedValue({ ...result([run()]), jobUrls: [`${JOB_URL}job/main`] });
  await jenkins.refresh();
  await settle();
  expect(graph.mock.calls.at(-1)?.[0]).toEqual([{ url: JOB_URL }]);
  expect(graph.mock.calls.at(-1)?.[4]?.knownLastBuilds).toBeUndefined();
  const NEW = "d".repeat(40);
  const calls = graph.mock.calls.length;
  actions.setGraphRows(makeGraphChain([NEW, SHA]));
  await until(() => graph.mock.calls.length > calls);
  const [jobs, , , shas, options] = graph.mock.calls.at(-1) ?? [];
  // Matched to the whole window: a job listed for the new commit has newer builds of the others too.
  expect(shas).toEqual([NEW, SHA]);
  expect(jobs).toEqual([{ url: JOB_URL }]);
  expect(options?.knownLastBuilds).toBeUndefined();
});

test("reading only some branch jobs is a notice, not a failure: automatic refresh doesn't wait longer and longer", async () => {
  const { jenkins, actions, graph } = await mountJenkins({ truncated: true });
  await jenkins.refresh();
  await settle();
  await jenkins.refresh();
  await settle();
  const calls = graph.mock.calls.length;
  await withClockOffset(45_000, async () => {
    actions.setActiveProviderView("git");
    actions.setActiveProviderView("dashboard");
    await until(() => graph.mock.calls.length > calls);
  });
  expect(graph.mock.calls.length).toBeGreaterThan(calls);
});

test("a Jenkins turned off asks Jenkins nothing, also for a forced load of one commit (the dashboard's Load commit)", async () => {
  const original = process.env[TOKEN_ENV];
  process.env[TOKEN_ENV] = "test-token";
  cleanup.push(() => {
    if (original === undefined) delete process.env[TOKEN_ENV];
    else process.env[TOKEN_ENV] = original;
  });
  const full = spyOn(api, "fetchJenkinsDataForSHAs").mockResolvedValue(result([run()]));
  cleanup.push(() => full.mockRestore());
  let jenkins!: ReturnType<typeof useJenkinsCI>;
  createRoot(dispose => {
    cleanup.push(dispose);
    const { state, actions } = createAppState();
    actions.setRepoPath("/repo/jenkins-off");
    actions.setActiveProviderView("dashboard");
    jenkins = useJenkinsCI({
      state,
      actions,
      adapters: jenkinsAdapters(),
      config: { enabled: false, username: "user", tokenEnvVar: TOKEN_ENV, jobs: [{ url: JOB_URL }] },
    });
  });
  await jenkins.fetchCommitDataForSHA(SHA, true);
  expect(full).not.toHaveBeenCalled();
});

/** Shown again minutes on (two by default): the automatic refresh asks Jenkins about what runs. */
async function refreshOnDashboard(
  actions: { setActiveProviderView: (view: string) => void },
  done: () => boolean,
  offset = 120_000,
) {
  await withClockOffset(offset, async () => {
    actions.setActiveProviderView("git");
    actions.setActiveProviderView("dashboard");
    await until(done);
  });
}

test("a build deleted while it ran leaves its commit, and the next refresh doesn't ask for it again", async () => {
  const { jenkins, actions, graph } = await mountJenkins();
  const building = run({ status: "running", conclusion: null });
  const running = spyOn(api, "fetchJenkinsRunsForBuilds").mockResolvedValue({
    data: [],
    gone: [building],
    error: null,
  });
  cleanup.push(() => running.mockRestore());
  graph.mockResolvedValue(result([building]));
  await jenkins.refresh();
  await settle();
  expect(jenkins.getCommitData(SHA)?.runs[0]?.status).toBe("running");
  // Jenkins lists it no more.
  graph.mockResolvedValue(result([]));
  await refreshOnDashboard(actions, () => running.mock.calls.length > 0);
  await until(() => (jenkins.getCommitData(SHA)?.runs.length ?? 0) === 0);
  const calls = graph.mock.calls.length;
  await refreshOnDashboard(actions, () => graph.mock.calls.length > calls, 240_000);
  expect(running).toHaveBeenCalledTimes(1);
});

test("a refused token wins over a running build's other error, and a running build's refusal asks nothing more", async () => {
  const { jenkins, state, actions, graph } = await mountJenkins();
  const running = spyOn(api, "fetchJenkinsRunsForBuilds").mockResolvedValue({
    data: [],
    gone: [],
    error: JENKINS_BANNER.fetchFailed,
  });
  cleanup.push(() => running.mockRestore());
  graph.mockResolvedValue(result([run({ status: "running", conclusion: null })]));
  await jenkins.refresh();
  await settle();
  graph.mockResolvedValue(result([], JENKINS_BANNER.authFailed, "auth"));
  const refused = () => {
    const status = state.providerStatusFor("jenkins");
    return status.kind === "error" && status.message === JENKINS_BANNER.authFailed;
  };
  await refreshOnDashboard(actions, refused);
  expect(state.providerStatusFor("jenkins")).toEqual({ kind: "error", message: JENKINS_BANNER.authFailed });

  // Reload lifts the freeze. Then the running build is refused: the jobs aren't asked.
  graph.mockResolvedValue(result([run({ status: "running", conclusion: null })]));
  await jenkins.refresh();
  await until(() => state.providerStatusFor("jenkins").kind !== "error");
  running.mockResolvedValue({ data: [], gone: [], error: JENKINS_BANNER.authFailed, failure: "auth" });
  const calls = graph.mock.calls.length;
  const asked = running.mock.calls.length;
  await refreshOnDashboard(actions, () => running.mock.calls.length > asked, 240_000);
  await until(() => state.providerStatusFor("jenkins").kind === "error");
  expect(state.providerStatusFor("jenkins")).toEqual({ kind: "error", message: JENKINS_BANNER.authFailed });
  expect(graph.mock.calls.length).toBe(calls);
});
