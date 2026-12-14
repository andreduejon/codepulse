/**
 * The Solid side of `core/ci/run-jobs.ts`: the jobs, errors and loaded runs kept per commit in the tree's memory (so a
 * tree mounted again for the same commit gets them back), the runs being read, and the loader over them. Open runs that
 * moved load again, open runs whose jobs hadn't arrived load once the tree is back, and leaving stops every request.
 */
import { type Accessor, createEffect, createMemo, createSignal, onCleanup, onMount, untrack } from "solid-js";
import { abortError } from "../../../core/abort";
import { createRunJobsLoader, type RunJobsLoader } from "../../../core/ci/run-jobs";
import {
  type ProviderTreeJob,
  type ProviderTreeJobFetchResult,
  type ProviderTreeRun,
  type RunAttempts,
  splitAttempts,
} from "../../../core/ci/run-tree";
import type { DebugEventSource } from "../../../core/debug-events";

/** A remembered signal: per commit, kept in the tree's memory. */
export type Remember = <T>(key: string, initial: () => T) => [Accessor<T>, (next: T) => void];

export interface RunJobs<TRaw, TJobRaw> {
  loader: RunJobsLoader<TRaw, TJobRaw>;
  fetchedJobs: Accessor<ReadonlyMap<string, ProviderTreeJob<TJobRaw>[]>>;
  jobErrors: Accessor<ReadonlyMap<string, string>>;
  loadingRuns: Accessor<ReadonlySet<string>>;
  /** A run's jobs split by attempt: none before they load. */
  jobsOf: (runId: string) => RunAttempts<TJobRaw>;
  /**
   * Once no request for the run's jobs is under way, a second one after a move included: what a copy reads then is
   * of the run as it is. Rejects when `signal` aborts.
   */
  settled: (runId: string, signal: AbortSignal) => Promise<void>;
}

export function useRunJobs<TRaw, TJobRaw>(opts: {
  remember: Remember;
  runs: () => readonly ProviderTreeRun<TRaw>[];
  fetchJobs: (run: ProviderTreeRun<TRaw>, signal: AbortSignal) => Promise<ProviderTreeJobFetchResult<TJobRaw>>;
  debugSource: () => DebugEventSource;
  isOpen: (runId: string) => boolean;
  jobsFinal?: (jobs: readonly ProviderTreeJob<TJobRaw>[]) => boolean;
  /** Each run's last seen signature, kept with the tree's other memory of the commit. */
  signatures: Map<string, string>;
  onNothing: (runId: string) => void;
  onAbort: (runId: string) => void;
}): RunJobs<TRaw, TJobRaw> {
  const [fetchedJobs, setFetchedJobs] = opts.remember(
    "fetchedJobs",
    (): ReadonlyMap<string, ProviderTreeJob<TJobRaw>[]> => new Map(),
  );
  const [jobErrors, setJobErrors] = opts.remember("jobErrors", (): ReadonlyMap<string, string> => new Map());
  const [loadedRuns, setLoadedRuns] = opts.remember("loadedRuns", (): ReadonlySet<string> => new Set());
  const [loadingRuns, setLoadingRuns] = createSignal<ReadonlySet<string>>(new Set());
  // The loader reads them untracked, as an update does: an effect that opens a run doesn't run again on what the
  // loading changes.
  const cell = <T>(get: () => T, set: (value: T) => void) => ({ get: () => untrack(get), set });
  const loader = createRunJobsLoader<TRaw, TJobRaw>({
    store: {
      jobs: cell(fetchedJobs, setFetchedJobs),
      errors: cell(jobErrors, setJobErrors),
      loaded: cell(loadedRuns, setLoadedRuns),
      loading: cell(loadingRuns, setLoadingRuns),
    },
    fetchJobs: opts.fetchJobs,
    get debugSource() {
      return opts.debugSource();
    },
    isOpen: opts.isOpen,
    currentRun: runId => opts.runs().find(run => run.id === runId),
    jobsFinal: opts.jobsFinal,
    onNothing: opts.onNothing,
    onAbort: opts.onAbort,
  });

  // Open runs whose status moved, or that still run (Jenkins' stages progress while it runs), load again.
  createEffect(() => {
    const runs = opts.runs();
    untrack(() => loader.runsMoved(runs, opts.signatures));
  });
  // Back from another tab or layout: an open run whose jobs had not arrived yet loads them again.
  onMount(() => loader.resume(opts.runs()));
  onCleanup(loader.stop);

  const waiters = new Set<{ runId: string; resolve: () => void }>();
  createEffect(() => {
    const loading = loadingRuns();
    for (const waiter of [...waiters])
      if (!loading.has(waiter.runId)) {
        waiters.delete(waiter);
        waiter.resolve();
      }
  });
  const settled = async (runId: string, signal: AbortSignal) => {
    // A request that ends with the run moved starts the next one at once: wait for that one too.
    while (untrack(loadingRuns).has(runId)) {
      if (signal.aborted) throw abortError(signal);
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => {
          waiters.delete(waiter);
          reject(abortError(signal));
        };
        const waiter = {
          runId,
          resolve: () => {
            signal.removeEventListener("abort", onAbort);
            resolve();
          },
        };
        signal.addEventListener("abort", onAbort, { once: true });
        waiters.add(waiter);
      });
    }
  };
  onCleanup(() => waiters.clear());

  const split = createMemo(() => new Map([...fetchedJobs()].map(([id, list]) => [id, splitAttempts(list)])));
  const none: RunAttempts<TJobRaw> = { latest: 1, current: [], attempts: [] };
  return { loader, fetchedJobs, jobErrors, loadingRuns, jobsOf: runId => split().get(runId) ?? none, settled };
}
