/**
 * Loading a CI run's jobs for its tree: one request per open run at a time, stopped when the run closes or the tree
 * goes, and again when the run moved while its request ran. Where the jobs, errors and the loaded and loading runs are
 * kept is the caller's (`RunJobsStore`): the terminal keeps them per commit, so a tree mounted again gets them back.
 */
import { isAbortError } from "../abort";
import { debugError } from "../banner";
import type { DebugEventSource } from "../debug-events";
import {
  isRunSettled,
  type ProviderTreeJob,
  type ProviderTreeJobFetchResult,
  type ProviderTreeRun,
  runSignature,
} from "./run-tree";

export type ProviderJobFetchOutcome<T> =
  | { kind: "result"; jobs: T[]; error: string | null }
  | { kind: "cancelled" }
  | { kind: "rejected"; jobs: T[]; error: string };

/**
 * A provider's jobs request, its failures as it says them (`error`), an unexpected one logged once as `Unavailable`,
 * and a stopped one as `cancelled`.
 */
export async function fetchProviderJobs<T>(
  fetcher: () => Promise<{ jobs: T[]; error: string | null; stale?: true }>,
  signal: AbortSignal,
  debugSource: DebugEventSource,
): Promise<ProviderJobFetchOutcome<T>> {
  try {
    const { stale, ...result } = await fetcher();
    // Too late for anyone (the settings changed meanwhile): not a run with no jobs, which would never load again.
    if (stale) return { kind: "cancelled" };
    return { kind: "result", ...result };
  } catch (err) {
    if (isAbortError(err, signal)) return { kind: "cancelled" };
    debugError(debugSource, err);
    return { kind: "rejected", jobs: [], error: "Unavailable" };
  }
}

/** A value the loader reads and replaces. */
export interface Cell<T> {
  get: () => T;
  set: (value: T) => void;
}

/** What the loader keeps, by run id. */
export interface RunJobsStore<TJobRaw> {
  /** Each run's jobs: what loaded, or what the run's own data had (`seed`) until then. */
  jobs: Cell<ReadonlyMap<string, ProviderTreeJob<TJobRaw>[]>>;
  /** Why a run's jobs did not load: Reload tries it again. */
  errors: Cell<ReadonlyMap<string, string>>;
  /** Runs whose jobs loaded. */
  loaded: Cell<ReadonlySet<string>>;
  /** Runs whose jobs are being read. */
  loading: Cell<ReadonlySet<string>>;
}

export interface RunJobsLoaderOptions<TRaw, TJobRaw> {
  store: RunJobsStore<TJobRaw>;
  fetchJobs: (run: ProviderTreeRun<TRaw>, signal: AbortSignal) => Promise<ProviderTreeJobFetchResult<TJobRaw>>;
  debugSource: DebugEventSource;
  /** Whether the run is open: a run that moved loads again only while it is. */
  isOpen: (runId: string) => boolean;
  /** The run as it is now, for loading again one that moved while its request ran. */
  currentRun: (runId: string) => ProviderTreeRun<TRaw> | undefined;
  /** Whether a run's jobs are final beyond their statuses (Jenkins: the test report is known). */
  jobsFinal?: (jobs: readonly ProviderTreeJob<TJobRaw>[]) => boolean;
  /** The run's request ended with an error or no jobs: nothing of it to put the cursor on. */
  onNothing?: (runId: string) => void;
  /** A run's request stopped (`abort`): what waited on it waits no more. */
  onAbort?: (runId: string) => void;
}

const without = <K, V>(map: ReadonlyMap<K, V>, key: K): Map<K, V> => {
  const next = new Map(map);
  next.delete(key);
  return next;
};
const withoutKey = <T>(set: ReadonlySet<T>, key: T): Set<T> => {
  const next = new Set(set);
  next.delete(key);
  return next;
};

export function createRunJobsLoader<TRaw, TJobRaw>(options: RunJobsLoaderOptions<TRaw, TJobRaw>) {
  const { store } = options;
  const controllers = new Map<string, AbortController>();
  /** Runs whose status changed while their jobs were loading: they load again when that request settles. */
  const reloadAfterLoad = new Set<string>();

  const stop = (): void => {
    for (const ctrl of controllers.values()) ctrl.abort();
    controllers.clear();
    reloadAfterLoad.clear();
    store.loading.set(new Set());
  };
  const clearLoading = (runId: string) => store.loading.set(withoutKey(store.loading.get(), runId));

  const load = async (run: ProviderTreeRun<TRaw>): Promise<void> => {
    if (store.loading.get().has(run.id)) return;
    const ctrl = new AbortController();
    controllers.set(run.id, ctrl);
    store.loading.set(new Set([...store.loading.get(), run.id]));
    store.errors.set(without(store.errors.get(), run.id));
    // Loaded again only once this read brings them: one stopped leaves the run to load when it opens.
    store.loaded.set(withoutKey(store.loaded.get(), run.id));
    try {
      const outcome = await fetchProviderJobs(
        () => options.fetchJobs(run, ctrl.signal),
        ctrl.signal,
        options.debugSource,
      );
      if (controllers.get(run.id) !== ctrl || outcome.kind === "cancelled") return;
      store.jobs.set(new Map(store.jobs.get()).set(run.id, outcome.jobs));
      store.errors.set(
        outcome.error ? new Map(store.errors.get()).set(run.id, outcome.error) : without(store.errors.get(), run.id),
      );
      store.loaded.set(
        outcome.error ? withoutKey(store.loaded.get(), run.id) : new Set([...store.loaded.get(), run.id]),
      );
      if (outcome.error || outcome.jobs.length === 0) options.onNothing?.(run.id);
    } finally {
      if (controllers.get(run.id) === ctrl) {
        controllers.delete(run.id);
        clearLoading(run.id);
        // The run changed while this request ran: load once more with the current run.
        if (reloadAfterLoad.delete(run.id) && options.isOpen(run.id)) {
          const current = options.currentRun(run.id);
          if (current) void load(current);
        }
      }
    }
  };

  return {
    load,
    /** Whether a run's jobs loaded, or are being read: opening it again reads nothing. */
    has: (runId: string) => store.loaded.get().has(runId) || store.loading.get().has(runId),
    /** What the run's own data has of its jobs, shown until they load. Jobs already there are kept. */
    seed(runId: string, jobs: ProviderTreeJob<TJobRaw>[]): boolean {
      if (jobs.length === 0 || store.jobs.get().has(runId)) return false;
      store.jobs.set(new Map(store.jobs.get()).set(runId, jobs));
      return true;
    },
    /** Stops a run's request (it closed): opened again, it loads once, not again for a move seen before. */
    abort(runId: string): void {
      controllers.get(runId)?.abort();
      controllers.delete(runId);
      reloadAfterLoad.delete(runId);
      clearLoading(runId);
      options.onAbort?.(runId);
    },
    /**
     * The runs whose jobs Reload reads again once the commit has: those that failed to load and those not settled.
     * Read before the commit reloads, as its runs then are.
     */
    unsettled(runs: readonly ProviderTreeRun<TRaw>[]): Set<string> {
      const errors = store.errors.get();
      const jobs = store.jobs.get();
      return new Set(
        runs
          .filter(run => errors.has(run.id) || !isRunSettled(run, jobs.get(run.id) ?? [], options.jobsFinal))
          .map(run => run.id),
      );
    },
    /**
     * Open runs that moved (another signature) or still run load their jobs again: one being read loads once more
     * when its request settles. A closed one loads them when it opens. `signatures` keeps each run's last seen
     * signature, a run seen first loading nothing.
     */
    runsMoved(runs: readonly ProviderTreeRun<TRaw>[], signatures: Map<string, string>): void {
      for (const run of runs) {
        const signature = runSignature(run);
        const previous = signatures.get(run.id);
        signatures.set(run.id, signature);
        if (previous === undefined) continue;
        if (previous === signature && run.status === "completed") continue;
        if (!options.isOpen(run.id)) {
          // Closed: its jobs are read again when it opens, not shown (or copied) as they were before it moved.
          if (store.loaded.get().has(run.id)) {
            const loaded = new Set(store.loaded.get());
            loaded.delete(run.id);
            store.loaded.set(loaded);
          }
          continue;
        }
        if (store.loading.get().has(run.id)) reloadAfterLoad.add(run.id);
        else if (store.loaded.get().has(run.id)) void load(run);
      }
    },
    /** Open runs whose jobs had not arrived when the tree went (another tab or layout) load them again. */
    resume(runs: readonly ProviderTreeRun<TRaw>[]): void {
      for (const run of runs)
        if (options.isOpen(run.id) && !store.loaded.get().has(run.id) && !store.errors.get().has(run.id))
          void load(run);
    },
    /** Stops every request: a tree mounted again (or for another commit) starts its own. */
    stop,
    /** Another commit: every request stopped, so none lands in its store, and nothing of the last one's kept. */
    reset(): void {
      stop();
      store.jobs.set(new Map());
      store.errors.set(new Map());
      store.loaded.set(new Set());
    },
  };
}

export type RunJobsLoader<TRaw, TJobRaw> = ReturnType<typeof createRunJobsLoader<TRaw, TJobRaw>>;
