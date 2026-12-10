import { formatDuration } from "../../../core/duration";
import type { GitHubJob } from "../../../core/github/types";
import type { JobLogEntry, JobLogSummaryLine } from "../shared/job-log-dialog";
import { stepsSummary } from "../shared/log-summary";

export function githubJobSummary(job: GitHubJob): JobLogSummaryLine[] {
  return stepsSummary("STEP", job.steps);
}

export function githubJobLogEntries(jobs: readonly GitHubJob[]): JobLogEntry[] {
  return jobs.map(job => ({
    id: job.id,
    name: job.name,
    detail: formatDuration(job.startedAt, job.completedAt) || undefined,
  }));
}
