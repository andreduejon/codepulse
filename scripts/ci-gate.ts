/**
 * The Release's gate: a commit is released only once CI passed for it on every runner the release builds on. The tests
 * run there, on each pull request and push, not again at the tag, so a flake meets a pull request instead of a release.
 *
 *   bun scripts/ci-gate.ts <sha>    waits for CI's checks on the commit (GITHUB_TOKEN, GITHUB_REPOSITORY), up to 45 min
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

/** A check run as GitHub's API lists it for a commit. */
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

async function checkRuns(repository: string, sha: string, token: string): Promise<CheckRun[]> {
  const runs: CheckRun[] = [];
  for (let page = 1; ; page++) {
    const response = await fetch(
      `https://api.github.com/repos/${repository}/commits/${sha}/check-runs?per_page=100&page=${page}`,
      { headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json" } },
    );
    if (!response.ok) throw new Error(`GitHub answered ${response.status} for the commit's checks`);
    const body = (await response.json()) as { check_runs: CheckRun[] };
    runs.push(...body.check_runs);
    if (body.check_runs.length < 100) return runs;
  }
}

if (import.meta.main) {
  const sha = process.argv[2];
  const token = process.env.GITHUB_TOKEN;
  const repository = process.env.GITHUB_REPOSITORY;
  if (!sha || !token || !repository)
    throw new Error("Usage: GITHUB_TOKEN=… GITHUB_REPOSITORY=… bun scripts/ci-gate.ts <sha>");
  const deadline = Date.now() + WAIT_MS;
  for (;;) {
    const verdict = ciVerdict(await checkRuns(repository, sha, token));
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
