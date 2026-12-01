/**
 * The Release's gate: a commit is released only once CI passed for it on every runner the release builds on. The tests
 * run there, on each pull request and push, not again at the tag, so a flake meets a pull request instead of a release.
 *
 *   bun scripts/ci-gate.ts <sha>    waits for CI's runs for pushes of the commit (GITHUB_TOKEN with actions: read,
 *                                   GITHUB_REPOSITORY), up to 45 min
 */

/** The runners CI checks on: the release's six targets' (ci.yml and publish.yml list the same). */
export const CI_RUNNERS = [
  "ubuntu-latest",
  "ubuntu-24.04-arm",
  "macos-15",
  "macos-15-intel",
  "windows-latest",
  "windows-11-arm",
] as const;

/** The checks a commit must pass: lint and types once, the tests on every runner. */
export const CI_CHECKS = ["Lint and types", ...CI_RUNNERS.map(runner => `Check ${runner}`)];

/** A job of a CI run as GitHub's API lists it (`Check ubuntu-latest`): its id grows with each attempt. */
export interface CheckRun {
  id: number;
  name: string;
  status: string;
  conclusion: string | null;
}

export type CiVerdict = { kind: "pass" } | { kind: "wait"; pending: string[] } | { kind: "fail"; failed: string[] };

/**
 * What CI says about a commit: each of its checks by its latest attempt (a flake re-run green counts green). One that
 * failed fails it; one still running or not started yet is waited for.
 */
export function ciVerdict(runs: readonly CheckRun[]): CiVerdict {
  const latest = new Map<string, CheckRun>();
  for (const run of runs) {
    const seen = latest.get(run.name);
    if (!seen || run.id > seen.id) latest.set(run.name, run);
  }
  const failed = CI_CHECKS.filter(name => {
    const run = latest.get(name);
    return run?.status === "completed" && run.conclusion !== "success";
  });
  if (failed.length > 0) return { kind: "fail", failed };
  const pending = CI_CHECKS.filter(name => latest.get(name)?.status !== "completed");
  return pending.length > 0 ? { kind: "wait", pending } : { kind: "pass" };
}

const WAIT_MS = 45 * 60_000;
const POLL_MS = 30_000;

/** A GitHub answer worth waiting out: rate limited, or its server failing. Anything else is a refusal. */
export const transientStatus = (status: number): boolean => status === 429 || status >= 500;

class GitHubAnswer extends Error {
  constructor(
    readonly status: number,
    what: string,
  ) {
    super(`GitHub answered ${status} for ${what}`);
  }
}

/**
 * The jobs of CI's runs for pushes of the commit (to develop and to main, say), each attempt's. A pull request's run is
 * left out: it tests the pull request merged into its base, not the commit, and a later one whose head is this commit
 * (a back-merge) would decide the release.
 */
export async function pushRunJobs(
  repository: string,
  sha: string,
  get: (path: string) => Promise<unknown>,
): Promise<CheckRun[]> {
  const runs = (await get(
    `/repos/${repository}/actions/workflows/ci.yml/runs?head_sha=${sha}&event=push&per_page=100`,
  )) as { workflow_runs: { id: number }[] };
  const jobs: CheckRun[] = [];
  for (const run of runs.workflow_runs) {
    const body = (await get(`/repos/${repository}/actions/runs/${run.id}/jobs?per_page=100`)) as { jobs: CheckRun[] };
    jobs.push(...body.jobs);
  }
  return jobs;
}

if (import.meta.main) {
  const sha = process.argv[2];
  const token = process.env.GITHUB_TOKEN;
  const repository = process.env.GITHUB_REPOSITORY;
  if (!sha || !token || !repository)
    throw new Error("Usage: GITHUB_TOKEN=… GITHUB_REPOSITORY=… bun scripts/ci-gate.ts <sha>");
  const get = async (path: string) => {
    const response = await fetch(`https://api.github.com${path}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" },
    });
    if (!response.ok) throw new GitHubAnswer(response.status, path);
    return response.json();
  };
  const deadline = Date.now() + WAIT_MS;
  for (;;) {
    let jobs: CheckRun[];
    try {
      jobs = await pushRunJobs(repository, sha, get);
    } catch (error) {
      // A rate limit, a failing server or a dropped connection is waited out; a refusal (no access) fails at once.
      if (error instanceof GitHubAnswer && !transientStatus(error.status)) throw error;
      if (Date.now() > deadline) throw error;
      console.log(`GitHub did not answer (${error instanceof Error ? error.message : String(error)}); trying again…`);
      await Bun.sleep(POLL_MS);
      continue;
    }
    const verdict = ciVerdict(jobs);
    if (verdict.kind === "pass") {
      console.log(`CI passed for ${sha}: ${CI_CHECKS.join(", ")}.`);
      break;
    }
    if (verdict.kind === "fail") {
      console.error(
        `CI failed for ${sha}: ${verdict.failed.join(", ")}. Fix it, or re-run the failed check, then this.`,
      );
      process.exit(1);
    }
    if (Date.now() > deadline) {
      console.error(`CI did not finish for ${sha} within 45 minutes: ${verdict.pending.join(", ")}.`);
      process.exit(1);
    }
    console.log(`Waiting for ${verdict.pending.join(", ")}…`);
    await Bun.sleep(POLL_MS);
  }
}
