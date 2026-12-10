/**
 * A GitHub Actions run as JSON to copy (`Copy run as JSON`): the run, every job loaded for it with its steps and
 * annotations, and of each failed job's failed step where it first went wrong and how it ended (`failureExcerpt`).
 */

import type { GitHubJob, GitHubStep, GitHubWorkflowRun } from "../../../core/github/types";
import { categorize } from "../../../core/status";
import { failureExcerpt, LOG_UNREADABLE } from "../shared/log-excerpt";

/** A failed job's log, read for the copy. */
export type ReadJobLog = (jobId: number, run: GitHubWorkflowRun, signal?: AbortSignal) => Promise<string>;

/**
 * When a step ran, to find its lines in the job's log by their timestamps. GitHub gives its times to the second, so
 * its last second is all in.
 */
function stepTime(step: GitHubStep | undefined): { start: number; end: number } | undefined {
  const start = step?.startedAt ? Date.parse(step.startedAt) : Number.NaN;
  const end = step?.completedAt ? Date.parse(step.completedAt) : Number.NaN;
  return Number.isNaN(start) || Number.isNaN(end) ? undefined : { start, end: end + 999 };
}

export async function githubRunJson(
  run: GitHubWorkflowRun,
  jobs: readonly GitHubJob[],
  readLog: ReadJobLog,
  signal?: AbortSignal,
): Promise<string> {
  const latest = jobs.reduce((max, job) => Math.max(max, job.runAttempt ?? 1), 1);
  const failed = jobs.filter(
    job => (job.runAttempt ?? 1) === latest && categorize(job.status, job.conclusion) === "fail",
  );
  const logs = await Promise.all(
    failed.map(async job => {
      const step = job.steps.find(candidate => categorize(candidate.status, candidate.conclusion) === "fail");
      const head = { job: job.name, step: step?.name ?? null };
      try {
        return { ...head, ...failureExcerpt(await readLog(job.id, run, signal), stepTime(step)) };
      } catch {
        return { ...head, error: LOG_UNREADABLE };
      }
    }),
  );
  return JSON.stringify(
    {
      provider: "github-actions",
      run: {
        name: run.name,
        number: run.runNumber,
        attempt: latest,
        status: run.status,
        conclusion: run.conclusion,
        commit: run.headSha,
        branch: run.headBranch ?? null,
        event: run.event,
        startedAt: run.startedAt ?? null,
        updatedAt: run.updatedAt,
        url: run.url ?? null,
      },
      jobs: jobs.map(job => ({
        name: job.name,
        attempt: job.runAttempt ?? null,
        status: job.status,
        conclusion: job.conclusion,
        startedAt: job.startedAt,
        completedAt: job.completedAt,
        url: run.url ? `${run.url}/job/${job.id}` : null,
        steps: job.steps.map(step => ({
          name: step.name,
          status: step.status,
          conclusion: step.conclusion,
          startedAt: step.startedAt,
          completedAt: step.completedAt,
        })),
        annotations: job.annotations ?? [],
      })),
      // Each failed job's failed step, from its log: none when nothing failed.
      logs,
    },
    null,
    2,
  );
}
