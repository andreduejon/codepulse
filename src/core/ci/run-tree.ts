/**
 * A CI provider's runs as a tree (GitHub Actions' workflow runs, Jenkins builds): runs, their jobs (a Jenkins stage)
 * and steps, the notes that say why a job failed, and the earlier attempts of a re-run. What the terminal draws and
 * how it moves through it, without drawing: the rows in their order, each row's key, where the cursor lands.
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

/** A selectable row under a job that says why it failed: `✗ src/auth.test.ts:42  Expected 200, received 401`. */
export interface ProviderTreeNote {
  id: string;
  /** `✗` in the error colour for a failure, `!` in the warning colour for a warning. */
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
  /** Why it failed, one selectable row each after the steps (GitHub annotations, Jenkins failed tests). */
  notes?: ProviderTreeNote[];
  /** A row above the notes with their count (`Annotations`); without it the notes follow the steps directly. */
  notesLabel?: string;
  /** The run attempt it belongs to (GitHub re-runs). The latest attempt's jobs show; earlier ones fold away. */
  attempt?: number;
  /** Muted text after the name (`  3 failed · 1,204 passed`), cut before the name when space is short. */
  tail?: string;
  raw: TJobRaw;
}

export interface ProviderTreeJobFetchResult<TJobRaw> {
  jobs: ProviderTreeJob<TJobRaw>[];
  error: string | null;
}

/** The jobs of an earlier attempt of a re-run, folded into one `attempt N` row. */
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

/** A row of the tree, in the order the cursor moves through them. */
export type RunTreeItem<TRaw, TJobRaw> =
  | { kind: "reload"; flatIndex: number }
  | { kind: "run"; run: ProviderTreeRun<TRaw>; flatIndex: number }
  | { kind: "job"; job: ProviderTreeJob<TJobRaw>; run: ProviderTreeRun<TRaw>; flatIndex: number }
  | { kind: "attempt"; attempt: AttemptGroup<TJobRaw>; run: ProviderTreeRun<TRaw>; flatIndex: number }
  | { kind: "copy"; run: ProviderTreeRun<TRaw>; flatIndex: number }
  | {
      kind: "note";
      note: ProviderTreeNote;
      job: ProviderTreeJob<TJobRaw>;
      run: ProviderTreeRun<TRaw>;
      flatIndex: number;
    };

/** A row's key: the same row keeps it as the tree changes around it, so the cursor stays on it. */
export function runTreeItemKey<TRaw, TJobRaw>(item: RunTreeItem<TRaw, TJobRaw>): string {
  switch (item.kind) {
    case "reload":
      return "reload";
    case "run":
      return `run:${item.run.id}`;
    case "job":
      return `job:${item.run.id}:${item.job.id}`;
    case "attempt":
      return `attempt:${item.run.id}:${item.attempt.number}`;
    case "copy":
      return `copy:${item.run.id}`;
    case "note":
      return `note:${item.run.id}:${item.job.id}:${item.note.id}`;
  }
}

/** The key of an earlier attempt, as the open attempts are kept: `runId:number`. */
export const attemptKey = (runId: string, number: number): string => `${runId}:${number}`;

/**
 * The tree's rows: the reload row when it can be used, each run, and under an open run its latest attempt's jobs, each
 * job's notes, the copy row (`copy`, once its jobs are there), and its earlier attempts, an open one with its jobs.
 */
export function runTreeItems<TRaw, TJobRaw>(options: {
  runs: readonly ProviderTreeRun<TRaw>[];
  reload: boolean;
  expandedRuns: ReadonlySet<string>;
  expandedAttempts: ReadonlySet<string>;
  jobsOf: (runId: string) => RunAttempts<TJobRaw>;
  copy: boolean;
}): RunTreeItem<TRaw, TJobRaw>[] {
  const items: RunTreeItem<TRaw, TJobRaw>[] = [];
  let idx = 0;
  if (options.reload) items.push({ kind: "reload", flatIndex: idx++ });
  for (const run of options.runs) {
    items.push({ kind: "run", run, flatIndex: idx++ });
    if (!options.expandedRuns.has(run.id)) continue;
    const { current, attempts } = options.jobsOf(run.id);
    for (const job of current) {
      items.push({ kind: "job", job, run, flatIndex: idx++ });
      for (const note of job.notes ?? []) items.push({ kind: "note", note, job, run, flatIndex: idx++ });
    }
    if (options.copy && current.length > 0) items.push({ kind: "copy", run, flatIndex: idx++ });
    for (const attempt of attempts) {
      items.push({ kind: "attempt", attempt, run, flatIndex: idx++ });
      if (!options.expandedAttempts.has(attemptKey(run.id, attempt.number))) continue;
      for (const job of attempt.jobs) items.push({ kind: "job", job, run, flatIndex: idx++ });
    }
  }
  return items;
}

/** Failure first: where an opened run puts the cursor, its first failed job, else its first job, else -1. */
export function firstJobIndex<TRaw, TJobRaw>(items: readonly RunTreeItem<TRaw, TJobRaw>[], runId: string): number {
  const failed = items.findIndex(
    item => item.kind === "job" && item.run.id === runId && categorize(item.job.status, item.job.conclusion) === "fail",
  );
  return failed >= 0 ? failed : items.findIndex(item => item.kind === "job" && item.run.id === runId);
}

/** The jobs Enter on a job moves between in the log (←/→): its attempt's. */
export function siblingJobs<TJobRaw>(
  split: RunAttempts<TJobRaw>,
  job: ProviderTreeJob<TJobRaw>,
): ProviderTreeJob<TJobRaw>[] {
  return (job.attempt ?? 1) === split.latest
    ? split.current
    : (split.attempts.find(a => a.number === job.attempt)?.jobs ?? [job]);
}
