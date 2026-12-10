/**
 * The CI tree's rows as the cursor moves through them (GitHub's Actions tab, Jenkins' Builds tab): the reload row, each
 * run, and under an open run its jobs, their notes, the copy row and its earlier attempts. Each row's key is made here
 * only, so the rows drawn and the rows the cursor moves through are the same. Nothing here draws or holds state.
 */
import type {
  AttemptGroup,
  ProviderTreeJob,
  ProviderTreeNote,
  ProviderTreeRun,
  RunAttempts,
} from "../../../core/ci/run-tree";
import { categorize } from "../../../core/status";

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

/** Each row's key: the same row keeps it as the tree changes around it, so the cursor stays on it. */
export const rowKey = {
  reload: "reload",
  run: (runId: string) => `run:${runId}`,
  job: (runId: string, jobId: string) => `job:${runId}:${jobId}`,
  attempt: (runId: string, number: number) => `attempt:${runId}:${number}`,
  copy: (runId: string) => `copy:${runId}`,
  note: (runId: string, jobId: string, noteId: string) => `note:${runId}:${jobId}:${noteId}`,
} as const;

export function runTreeItemKey<TRaw, TJobRaw>(item: RunTreeItem<TRaw, TJobRaw>): string {
  switch (item.kind) {
    case "reload":
      return rowKey.reload;
    case "run":
      return rowKey.run(item.run.id);
    case "job":
      return rowKey.job(item.run.id, item.job.id);
    case "attempt":
      return rowKey.attempt(item.run.id, item.attempt.number);
    case "copy":
      return rowKey.copy(item.run.id);
    case "note":
      return rowKey.note(item.run.id, item.job.id, item.note.id);
  }
}

/** An earlier attempt as the open attempts keep it: `runId:number`. */
export const attemptKey = (runId: string, number: number): string => `${runId}:${number}`;

/**
 * The tree's rows: the reload row when it can be used, each run, and under an open run its latest attempt's jobs, each
 * job's notes, the copy row (see `copyRowShown`), and its earlier attempts, an open one with its jobs.
 */
export function runTreeItems<TRaw, TJobRaw>(options: {
  runs: readonly ProviderTreeRun<TRaw>[];
  reload: boolean;
  expandedRuns: ReadonlySet<string>;
  expandedAttempts: ReadonlySet<string>;
  jobsOf: (runId: string) => RunAttempts<TJobRaw>;
  /** Whether runs can be copied at all. */
  canCopy: boolean;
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
    if (copyRowShown(options.canCopy, current)) items.push({ kind: "copy", run, flatIndex: idx++ });
    for (const attempt of attempts) {
      items.push({ kind: "attempt", attempt, run, flatIndex: idx++ });
      if (!options.expandedAttempts.has(attemptKey(run.id, attempt.number))) continue;
      for (const job of attempt.jobs) items.push({ kind: "job", job, run, flatIndex: idx++ });
    }
  }
  return items;
}

/** An open run's copy row shows once its jobs are there: the rows the cursor moves through and those drawn both ask. */
export const copyRowShown = (canCopy: boolean, jobs: readonly unknown[]): boolean => canCopy && jobs.length > 0;

/** Failure first: where an opened run puts the cursor, its first failed job, else its first job, else -1. */
export function firstJobIndex<TRaw, TJobRaw>(items: readonly RunTreeItem<TRaw, TJobRaw>[], runId: string): number {
  const failed = items.findIndex(
    item => item.kind === "job" && item.run.id === runId && categorize(item.job.status, item.job.conclusion) === "fail",
  );
  return failed >= 0 ? failed : items.findIndex(item => item.kind === "job" && item.run.id === runId);
}

/** The page `o` opens for a row: a note's own or its job's, an earlier attempt's, a run's or a job's. */
export function rowUrl<TRaw, TJobRaw>(item: RunTreeItem<TRaw, TJobRaw> | undefined): string | null | undefined {
  if (item?.kind === "note") return item.note.url ?? item.job.url;
  if (item?.kind === "attempt") return item.run.url ? `${item.run.url}/attempts/${item.attempt.number}` : null;
  return item?.kind === "run" ? item.run.url : item?.kind === "job" ? item.job.url : null;
}
