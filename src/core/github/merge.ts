/** GitHub runs and jobs as the cache keeps them, and how new ones merge in. */
import { mergeById } from "../merge-by-id";
import { arr, nullNum, nullStr, num, oneOf, opt, recordOf, shape, str } from "../schema";
import type { GitHubAnnotation, GitHubJob, GitHubStep, GitHubWorkflowRun } from "./types";

export interface GitHubCacheEntry {
  sha: string;
  runs: GitHubWorkflowRun[];
  /** Completed jobs + steps keyed by run id. Log text is stored as a separate artifact. */
  jobs?: Record<string, GitHubJob[]>;
}

export const isTerminalGitHubRun = (run: { status: string }): boolean => run.status === "completed";

const isGitHubWorkflowRun = shape<GitHubWorkflowRun>({
  id: num,
  name: str,
  status: str,
  conclusion: nullStr,
  headSha: str,
  event: str,
  runNumber: num,
  updatedAt: str,
});

const isGitHubStep = shape<GitHubStep>({
  name: str,
  status: str,
  conclusion: nullStr,
  number: num,
  startedAt: nullStr,
  completedAt: nullStr,
});

const isGitHubAnnotation = shape<GitHubAnnotation>({
  level: oneOf("failure", "warning", "notice"),
  path: str,
  line: nullNum,
  message: str,
});

const isGitHubJob = shape<GitHubJob>({
  id: num,
  name: str,
  status: str,
  conclusion: nullStr,
  startedAt: nullStr,
  completedAt: nullStr,
  steps: arr(isGitHubStep),
  annotations: opt(arr(isGitHubAnnotation)),
  runAttempt: opt(num),
});

export const isGitHubCacheEntry = shape<GitHubCacheEntry>({
  sha: str,
  runs: arr(isGitHubWorkflowRun),
  jobs: opt(recordOf(arr(isGitHubJob))),
});

/**
 * A commit's runs, each the newest read of it, the newest started first: GitHub numbers runs in the order they start,
 * so a workflow that started later goes on top, and a run (or its re-run) keeps its place while it updates.
 */
export const mergeGitHubRuns = (
  existing: readonly GitHubWorkflowRun[],
  incoming: readonly GitHubWorkflowRun[],
): GitHubWorkflowRun[] => mergeById(existing, incoming).sort((a, b) => b.id - a.id);

export const mergeGitHubJobs = (
  existing: Record<string, GitHubJob[]> | undefined,
  incoming: Record<string, GitHubJob[]>,
): Record<string, GitHubJob[]> => ({ ...existing, ...incoming });

export function jobsMapFromGitHubCache(jobsCache: ReadonlyMap<number, GitHubJob[]>, runIds: readonly number[]) {
  const jobs: Record<string, GitHubJob[]> = {};
  for (const id of runIds) {
    const cached = jobsCache.get(id);
    if (cached && cached.length > 0) jobs[String(id)] = cached;
  }
  return jobs;
}

/**
 * A commit's finished runs merged into its snapshot. `freshJobs` holds the jobs read with these runs: a run without
 * them loses the jobs cached before, since a re-run's earlier jobs are not its jobs and are asked for again. A run
 * saved newer than its incoming read (a re-run another window saved) stays as saved, with its jobs.
 */
export function mergeGitHubEntry(
  sha: string,
  existing: GitHubCacheEntry | null,
  incoming: readonly GitHubWorkflowRun[],
  freshJobs: ReadonlyMap<number, GitHubJob[]>,
): GitHubCacheEntry {
  const saved = new Map(existing?.runs.map(run => [run.id, Date.parse(run.updatedAt)]));
  const older = (run: GitHubWorkflowRun) => Date.parse(run.updatedAt) < (saved.get(run.id) ?? Number.NaN);
  const current = incoming.filter(run => !older(run));
  const jobs = mergeGitHubJobs(
    existing?.jobs,
    jobsMapFromGitHubCache(
      freshJobs,
      current.filter(run => freshJobs.has(run.id)).map(run => run.id),
    ),
  );
  for (const run of current) if (!freshJobs.has(run.id)) delete jobs[String(run.id)];
  return { sha, runs: mergeGitHubRuns(existing?.runs ?? [], current), jobs };
}
