/**
 * A CI provider's runs (GitHub Actions' workflow runs, Jenkins builds) with their jobs (a Jenkins stage) and steps, the
 * notes that say why a job failed, and the earlier attempts of a re-run: what they are and what follows from them (an
 * attempt's status, a settled run, a moved run). How the terminal lays them out is `tui/providers/shared/run-tree-model.ts`.
 */
import { categorize } from "../status";

export interface ProviderTreeStep {
  id: string;
  name: string;
  status: string;
  conclusion: string | null;
}

export interface ProviderTreeRun<TRaw> {
  id: string;
  label: string;
  status: string;
  conclusion: string | null;
  runNumber: number;
  /** When it last changed: its age. */
  updatedAt: string;
  /** The run's web page, opened with `o`. */
  url?: string;
  raw: TRaw;
}

/** Why a job failed, or what it warns of: an annotation, a failed test (`src/auth.test.ts:42  Expected 200, …`). */
export interface ProviderTreeNote {
  id: string;
  /** A failure or a warning. */
  mark: "fail" | "warning";
  text: string;
  /** Its web page for `o`; the job's page otherwise. */
  url?: string;
  /** Text to find in the job's log when the note is opened (an annotation's message). */
  search?: string;
}

export interface ProviderTreeJob<TJobRaw> {
  id: string;
  name: string;
  status: string;
  conclusion: string | null;
  /** When it ended: an earlier attempt's age. */
  completedAt: string | null;
  steps: ProviderTreeStep[];
  /** The job's web page, opened with `o`. */
  url?: string;
  /** Why it failed (GitHub annotations, Jenkins failed tests). */
  notes?: ProviderTreeNote[];
  /** What the notes are, as a heading over them (`Annotations`); none, they follow the steps directly. */
  notesLabel?: string;
  /** The run attempt it belongs to (GitHub re-runs). */
  attempt?: number;
  /** What the job adds after its name (`  3 failed · 1,204 passed`). */
  tail?: string;
  raw: TJobRaw;
}

export interface ProviderTreeJobFetchResult<TJobRaw> {
  jobs: ProviderTreeJob<TJobRaw>[];
  error: string | null;
  /** Answered after the settings or the repository changed: as if cancelled, the run isn't loaded. */
  stale?: true;
}

/** The jobs of an earlier attempt of a re-run. */
export interface AttemptGroup<TJobRaw> {
  number: number;
  jobs: ProviderTreeJob<TJobRaw>[];
}

/** A run's jobs split by attempt: the latest attempt's number and jobs, and earlier attempts newest first. */
export interface RunAttempts<TJobRaw> {
  latest: number;
  current: ProviderTreeJob<TJobRaw>[];
  attempts: AttemptGroup<TJobRaw>[];
}

export function splitAttempts<TJobRaw>(jobs: readonly ProviderTreeJob<TJobRaw>[]): RunAttempts<TJobRaw> {
  const latest = jobs.reduce((max, job) => Math.max(max, job.attempt ?? 1), 1);
  const earlier = new Map<number, ProviderTreeJob<TJobRaw>[]>();
  for (const job of jobs) {
    const number = job.attempt ?? 1;
    if (number !== latest) earlier.set(number, [...(earlier.get(number) ?? []), job]);
  }
  return {
    latest,
    current: jobs.filter(job => (job.attempt ?? 1) === latest),
    attempts: [...earlier]
      .sort((a, b) => b[0] - a[0])
      .map(([number, attemptJobs]): AttemptGroup<TJobRaw> => ({ number, jobs: attemptJobs })),
  };
}

/** An attempt's status from its jobs: failed if one failed, running if one runs, cancelled if all were. */
export function attemptStatus<TJobRaw>(jobs: readonly ProviderTreeJob<TJobRaw>[]): {
  status: string;
  conclusion: string | null;
} {
  const categories = jobs.map(job => categorize(job.status, job.conclusion));
  if (categories.includes("fail")) return { status: "completed", conclusion: "failure" };
  if (categories.includes("running")) return { status: "in_progress", conclusion: null };
  if (categories.includes("queued")) return { status: "queued", conclusion: null };
  if (categories.length > 0 && categories.every(c => c === "cancelled"))
    return { status: "completed", conclusion: "cancelled" };
  return { status: "completed", conclusion: "success" };
}

/** When the last of these jobs ended: an earlier attempt's age. */
export const lastFinished = <TJobRaw>(jobs: readonly ProviderTreeJob<TJobRaw>[]): string | null =>
  jobs.reduce<string | null>(
    (latest, job) => (job.completedAt && (!latest || job.completedAt > latest) ? job.completedAt : latest),
    null,
  );

/**
 * Completed, with every loaded job and step completed, and its jobs final beyond their statuses (`jobsFinal`: Jenkins'
 * test report known): its jobs and steps cannot change any more, so Reload leaves them.
 */
export function isRunSettled<TRaw, TJobRaw>(
  run: ProviderTreeRun<TRaw>,
  jobs: readonly ProviderTreeJob<TJobRaw>[],
  jobsFinal?: (jobs: readonly ProviderTreeJob<TJobRaw>[]) => boolean,
): boolean {
  return (
    run.status === "completed" &&
    jobs.every(job => job.status === "completed" && job.steps.every(step => step.status === "completed")) &&
    (jobsFinal?.(jobs) ?? true)
  );
}

/** What says a run moved: an open run whose signature changed, or one still running, loads its jobs again. */
export const runSignature = <TRaw>(run: ProviderTreeRun<TRaw>): string =>
  `${run.status}:${run.conclusion}:${run.updatedAt}`;

/** The jobs of the same attempt as `job`: those a log moves between. */
export function siblingJobs<TJobRaw>(
  split: RunAttempts<TJobRaw>,
  job: ProviderTreeJob<TJobRaw>,
): ProviderTreeJob<TJobRaw>[] {
  return (job.attempt ?? 1) === split.latest
    ? split.current
    : (split.attempts.find(a => a.number === job.attempt)?.jobs ?? [job]);
}
