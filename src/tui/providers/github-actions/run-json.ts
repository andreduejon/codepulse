/**
 * A GitHub Actions run as JSON to copy (`Copy run as JSON`): the run, every job loaded for it with its steps and
 * annotations, of each failed job's failed step where it first went wrong and how it ended (`failureExcerpt`), and
 * the artifacts the run uploaded.
 */

import { isAbortError } from "../../../core/abort";
import type { GitHubArtifact, GitHubJob, GitHubStep, GitHubWorkflowRun } from "../../../core/github/types";
import { categorize } from "../../../core/status";
import { ARTIFACTS_UNREADABLE, listedArtifacts } from "../shared/artifacts";
import { failureExcerpt, LOG_UNREADABLE, logOrigin } from "../shared/log-excerpt";

/** A failed job's log, read for the copy. */
export type ReadJobLog = (jobId: number, run: GitHubWorkflowRun, signal?: AbortSignal) => Promise<string>;
/** The artifacts a run uploaded, and how many it has. */
export type ReadRunArtifacts = (
  runId: number,
  signal?: AbortSignal,
) => Promise<{ total: number; artifacts: GitHubArtifact[] }>;

/** What the copy reads a run's logs and artifacts from. */
export interface RunReaders {
  readLog: ReadJobLog;
  readArtifacts?: ReadRunArtifacts;
}

/**
 * A finished run's artifacts, failure evidence first, each with its page on GitHub (a download behind GitHub's
 * login); null while the run goes on (it uploads them as it goes).
 */
async function runArtifacts(run: GitHubWorkflowRun, readers: RunReaders, signal?: AbortSignal) {
  if (!readers.readArtifacts || run.status !== "completed") return null;
  try {
    const { total, artifacts } = await readers.readArtifacts(run.id, signal);
    const runUrl = run.url?.replace(/\/attempts\/\d+$/, "");
    return {
      total,
      access: "the URLs need a GitHub login",
      items: listedArtifacts(artifacts, artifact => artifact.name).map(artifact => ({
        name: artifact.name,
        sizeBytes: artifact.sizeBytes,
        expired: artifact.expired,
        url: runUrl ? `${runUrl}/artifacts/${artifact.id}` : null,
      })),
    };
  } catch (err) {
    if (isAbortError(err, signal)) throw err;
    return { error: ARTIFACTS_UNREADABLE };
  }
}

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
  readers: RunReaders,
  signal?: AbortSignal,
): Promise<string> {
  const latest = jobs.reduce((max, job) => Math.max(max, job.runAttempt ?? 1), 1);
  const failed = jobs.filter(
    job => (job.runAttempt ?? 1) === latest && categorize(job.status, job.conclusion) === "fail",
  );
  const [logs, artifacts] = await Promise.all([
    Promise.all(
      failed.map(async job => {
        const step = job.steps.find(candidate => categorize(candidate.status, candidate.conclusion) === "fail");
        const head = { job: job.name, step: step?.name ?? null };
        try {
          const log = await readers.readLog(job.id, run, signal);
          // GitHub gives the whole job log: its lines are numbered from its start, as the Logs dialog numbers them.
          return { ...head, ...logOrigin("job log"), ...failureExcerpt(log, stepTime(step)) };
        } catch (err) {
          if (isAbortError(err, signal)) throw err;
          return { ...head, error: LOG_UNREADABLE };
        }
      }),
    ),
    runArtifacts(run, readers, signal),
  ]);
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
      // The artifacts the run uploaded (reports, screenshots): null while it runs.
      artifacts,
    },
    null,
    2,
  );
}
