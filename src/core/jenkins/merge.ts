/** Jenkins builds and stages as the cache keeps them, and how new ones merge in. */
import { mergeById } from "../merge-by-id";
import { arr, nullable, nullStr, num, opt, recordOf, shape, str } from "../schema";
import type { JenkinsJob, JenkinsJobFetchResult, JenkinsRun, JenkinsStage, JenkinsTestReport } from "./types";

export interface JenkinsCacheEntry {
  sha: string;
  runs: JenkinsRun[];
  /** Pipeline jobs + stages keyed by run id. Log text is stored as a separate artifact. */
  jobs?: Record<string, JenkinsJob[]>;
}

export const isTerminalJenkinsRun = (run: JenkinsRun): boolean => run.status === "completed";

const isJenkinsRun = shape<JenkinsRun>({
  id: str,
  name: str,
  status: str,
  conclusion: nullStr,
  headSha: str,
  runNumber: num,
  startedAt: nullStr,
  updatedAt: str,
  url: str,
  jobLabel: str,
  jobUrl: str,
});

const isJenkinsStage = shape<JenkinsStage>({
  id: str,
  name: str,
  status: str,
  conclusion: nullStr,
  startedAt: nullStr,
  completedAt: nullStr,
});

const isJenkinsTestReport = shape<JenkinsTestReport>({
  passCount: num,
  failCount: num,
  skipCount: num,
  failed: arr(shape({ className: str, name: str, details: nullStr, stackTrace: nullStr })),
});

const isJenkinsJob = shape<JenkinsJob>({
  id: str,
  name: str,
  status: str,
  conclusion: nullStr,
  startedAt: nullStr,
  completedAt: nullStr,
  steps: arr(isJenkinsStage),
  tests: opt(nullable(isJenkinsTestReport)),
});

export const isJenkinsCacheEntry = shape<JenkinsCacheEntry>({
  sha: str,
  runs: arr(isJenkinsRun),
  jobs: opt(recordOf(arr(isJenkinsJob))),
});

export const mergeJenkinsRuns = (existing: readonly JenkinsRun[], incoming: readonly JenkinsRun[]): JenkinsRun[] =>
  mergeById(existing, incoming);

export const mergeJenkinsJobs = (
  existing: Record<string, JenkinsJob[]> | undefined,
  incoming: Record<string, JenkinsJob[]>,
): Record<string, JenkinsJob[]> => ({ ...existing, ...incoming });

export function jobsMapFromCache(jobsCache: ReadonlyMap<string, JenkinsJobFetchResult>, runIds: readonly string[]) {
  const jobs: Record<string, JenkinsJob[]> = {};
  for (const id of runIds) {
    const cached = jobsCache.get(id);
    if (cached && cached.error === null && cached.jobs.length > 0) jobs[id] = cached.jobs;
  }
  return jobs;
}
