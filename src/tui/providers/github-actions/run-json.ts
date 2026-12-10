/**
 * A GitHub Actions run as JSON to copy (`Copy run as JSON`): the run, every job loaded for it with its steps and
 * annotations, and the end of each failed job's log, up to where its failed step ended.
 */

import type { GitHubJob, GitHubWorkflowRun } from "../../../core/github/types";
import { categorize } from "../../../core/status";
import { LOG_UNREADABLE, logExcerpt } from "../shared/log-excerpt";

/** A failed job's log, read for the copy. */
export type ReadJobLog = (jobId: number, run: GitHubWorkflowRun, signal?: AbortSignal) => Promise<string>;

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
        return { ...head, lines: logExcerpt(await readLog(job.id, run, signal), { untilLastError: true }) };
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
      // The end of each failed job's log: none when nothing failed.
      logs,
    },
    null,
    2,
  );
}
