import type { MouseEvent, Renderable } from "@opentui/core";
import { createEffect, createMemo, createSignal, For, type JSX, onCleanup, onMount, Show, untrack } from "solid-js";
import { isAbortError } from "../../../core/abort";
import { debugError } from "../../../core/banner";
import type { DebugEventSource } from "../../../core/debug-events";
import { categorize } from "../../../core/status";
import { createRememberedSignal } from "../../components/detail-memory";
import { useHoverTip } from "../../components/hover-tip";
import { useClipboard } from "../../hooks/use-clipboard";
import { useT } from "../../hooks/use-t";
import { BUSY } from "../../utils/busy-text";
import { formatDateTime, formatRelativeDate } from "../../utils/date";
import { statusIcon } from "../../utils/status-icon";
import { type CancelledWord, runStatusWord } from "./detail-legend";
import {
  CopiedBadge,
  NotCopiedBadge,
  ProviderActionRow,
  ProviderSummaryRow,
  ScrollingLabel,
  useDetailRowMouse,
} from "./detail-rows";
import { type DetailTabNavProps, toggleInSet, useDetailTree } from "./detail-tree";
import { useOpenRowShortcut } from "./open-row";
import { fetchProviderJobs } from "./provider-job-fetch";
import { statusColor } from "./status";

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

/** The jobs of an earlier attempt of a re-run, folded into one `attempt N` row. */
interface AttemptGroup<TJobRaw> {
  number: number;
  jobs: ProviderTreeJob<TJobRaw>[];
}

/** A run's jobs split by attempt: the latest attempt's jobs, and earlier attempts newest first. */
function splitAttempts<TJobRaw>(jobs: ProviderTreeJob<TJobRaw>[]) {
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
function attemptStatus<TJobRaw>(jobs: ProviderTreeJob<TJobRaw>[]): { status: string; conclusion: string | null } {
  const categories = jobs.map(job => categorize(job.status, job.conclusion));
  if (categories.includes("fail")) return { status: "completed", conclusion: "failure" };
  if (categories.includes("running")) return { status: "in_progress", conclusion: null };
  if (categories.includes("queued")) return { status: "queued", conclusion: null };
  if (categories.length > 0 && categories.every(c => c === "cancelled"))
    return { status: "completed", conclusion: "cancelled" };
  return { status: "completed", conclusion: "success" };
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

export interface ProviderTreeJobFetchResult<TJobRaw> {
  jobs: ProviderTreeJob<TJobRaw>[];
  error: string | null;
}

/** What a tree records about a commit besides its open rows; mutable, so no effect runs again on it. */
interface OpenedMemory {
  /** The commit the run statuses and the single opened run belong to. */
  dataKey: string | null;
  /** The commit whose first failed run was opened on entering the tab (once, so closing it sticks). */
  failureOpenedKey: string | null;
  /** The single run opened on its own (`id:number`), so closing it sticks too. */
  autoExpandedSignature: string | null;
  /** Each run's last seen status: an open run whose status moved loads its jobs again. */
  runSignatures: Map<string, string>;
  /** The target run opened on its own, and the one the focus was put on (`commit\0run`): once each. */
  targetOpenedKey: string | null;
  targetFocusedKey: string | null;
}

const newOpenedMemory = (): OpenedMemory => ({
  dataKey: null,
  failureOpenedKey: null,
  autoExpandedSignature: null,
  runSignatures: new Map(),
  targetOpenedKey: null,
  targetFocusedKey: null,
});

type FlatItem<TRaw, TJobRaw> =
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

/** How long the dashboard's event stays selected before its run opens (and loads its jobs) on its own. */
const TARGET_OPEN_DELAY_MS = 400;
const STATUS_COL_WIDTH = 2;

export interface ProviderRunTreeProps<TRaw, TJobRaw> extends DetailTabNavProps {
  runs: ProviderTreeRun<TRaw>[];
  fetchJobsForRun: (run: ProviderTreeRun<TRaw>, signal?: AbortSignal) => Promise<ProviderTreeJobFetchResult<TJobRaw>>;
  debugSource: DebugEventSource;
  dataKey: string;
  getInitialJobsForRun?: (run: ProviderTreeRun<TRaw>) => ProviderTreeJob<TJobRaw>[];
  onOpenJobAction?: (
    job: ProviderTreeJob<TJobRaw>,
    run: ProviderTreeRun<TRaw>,
    jobs?: ProviderTreeJob<TJobRaw>[],
  ) => void;
  /** Enter on a note (an annotation, a failed test). */
  onOpenNote?: (
    note: ProviderTreeNote,
    job: ProviderTreeJob<TJobRaw>,
    run: ProviderTreeRun<TRaw>,
    jobs: ProviderTreeJob<TJobRaw>[],
  ) => void;
  /** Footer verb for Enter on a note (`view in log`). */
  noteAction?: string;
  summaryLabel: string;
  jobsLoadingText?: string;
  noJobsText?: string;
  autoExpandSingleRun?: boolean;
  /** When false, notes leave out their `✗`/`!` (Jenkins: every listed test failed). */
  noteMarks?: boolean;
  onReloadCommit?: () => void | Promise<void>;
  /**
   * Whether a finished run's loaded jobs are final beyond their statuses (Jenkins: the test report is known). One that
   * is not loads again on Reload, like a run still running or one that failed to load.
   */
  jobsFinal?: (jobs: readonly ProviderTreeJob<TJobRaw>[]) => boolean;
  reloadLabel?: string;
  reloadBusy?: boolean;
  /** Muted text after the reload label while it is busy (`fetching runs…`). */
  reloadBusyText?: string;
  reloadEnabled?: boolean;
  /** When false, hide the count row. Unknown must not look like zero. */
  showSummary?: boolean;
  /** Open the first failed run when the tab gets focus (default true). */
  openFailedRun?: boolean;
  /**
   * The run the tree is shown for (the dashboard's event): it opens at once, its name takes `targetColor`, and the
   * tab's focus starts on it. Failure-first then opens nothing else.
   */
  targetRunId?: string;
  targetColor?: string;
  /** How long the target stays selected before its run opens (TARGET_OPEN_DELAY_MS): a test's shorter wait. */
  targetOpenDelayMs?: number;
  /** How a stopped run's mark reads under the mouse, as the tab's legend says it (`cancelled` by default). */
  cancelled?: CancelledWord;
  /**
   * A row after an open run's jobs that copies the run as JSON (`Copy run as JSON`): `json` builds it from the run and
   * every job loaded for it, earlier attempts' too, reading what it needs (a failed step's log) through `signal`.
   */
  copyRun?: {
    label: string;
    json: (run: ProviderTreeRun<TRaw>, jobs: ProviderTreeJob<TJobRaw>[], signal: AbortSignal) => Promise<string>;
  };
}

export function ProviderRunTree<TRaw, TJobRaw>(props: Readonly<ProviderRunTreeProps<TRaw, TJobRaw>>) {
  const t = useT();
  /** A run's or job's age shows its full date and time under the mouse. */
  const hoverTip = useHoverTip();
  // What the user opened and what loaded for it, per commit: kept in the memory when there is one.
  const dataKey = () => props.dataKey;
  const remembered = <T,>(key: string, initial: () => T) => createRememberedSignal(props.memory, key, dataKey, initial);
  const [expandedRuns, setExpandedRuns] = remembered("expandedRuns", () => new Set<string>());
  /** Open earlier attempts, as `runId:number`. */
  const [expandedAttempts, setExpandedAttempts] = remembered("expandedAttempts", () => new Set<string>());
  const [fetchedJobs, setFetchedJobs] = remembered("fetchedJobs", () => new Map<string, ProviderTreeJob<TJobRaw>[]>());
  const [jobErrors, setJobErrors] = remembered("jobErrors", () => new Map<string, string>());
  const [loadedRuns, setLoadedRuns] = remembered("loadedRuns", () => new Set<string>());
  /** Which commit already had its failed run opened, the single run opened, and each run's last seen status. */
  const opened = props.memory?.("opened", newOpenedMemory) ?? newOpenedMemory();
  if (opened.dataKey !== props.dataKey) {
    opened.dataKey = props.dataKey;
    opened.autoExpandedSignature = null;
    opened.runSignatures.clear();
  }
  const [loadingRuns, setLoadingRuns] = createSignal<Set<string>>(new Set());
  /** Runs being copied (their failed step's log read first), and what each copy waits on. */
  const [copyingRuns, setCopyingRuns] = createSignal<ReadonlySet<string>>(new Set());
  const copyControllers = new Map<string, AbortController>();
  const { copiedId, copyToClipboard } = useClipboard();
  /** The run whose copy just failed: `✗ not copied` beside its row, for as long as `✓ copied` would show. */
  const [notCopied, setNotCopied] = createSignal<string | null>(null);
  let notCopiedTimer: ReturnType<typeof setTimeout> | undefined;
  const copyFailed = (runId: string) => {
    setNotCopied(runId);
    if (notCopiedTimer) clearTimeout(notCopiedTimer);
    notCopiedTimer = setTimeout(() => setNotCopied(null), 1500);
  };
  onCleanup(() => {
    if (notCopiedTimer) clearTimeout(notCopiedTimer);
  });
  const [pendingFocusRunId, setPendingFocusRunId] = createSignal<string | null>(null);
  const fetchControllers = new Map<string, AbortController>();
  /** Runs whose status changed while their jobs were loading; they load again when that request settles. */
  const reloadAfterLoad = new Set<string>();
  let previousDataKey = props.dataKey;

  const itemKey = (item: FlatItem<TRaw, TJobRaw>) =>
    item.kind === "reload"
      ? "reload"
      : item.kind === "run"
        ? `run:${item.run.id}`
        : item.kind === "job"
          ? `job:${item.run.id}:${item.job.id}`
          : item.kind === "attempt"
            ? `attempt:${item.run.id}:${item.attempt.number}`
            : item.kind === "copy"
              ? `copy:${item.run.id}`
              : `note:${item.run.id}:${item.job.id}:${item.note.id}`;

  const reloadEnabled = () => props.reloadEnabled !== false && !!props.onReloadCommit;
  const reloadBusy = () => !!props.reloadBusy;
  const reloadLabel = () => props.reloadLabel ?? "Reload commit";
  const reloadHint = () => (reloadLabel() === "Load commit" ? "load" : "reload");

  const rows = useDetailRowMouse({
    mouseEnabled: () => props.mouseEnabled,
    onMouseFocus: props.onMouseFocus,
    setDetailCursorIndex: props.setDetailCursorIndex,
    activate: () => activateCurrentItem(),
    inert: key => key === "reload" && (!reloadEnabled() || reloadBusy()),
  });
  const { mouseRow, hoverBg } = rows;

  // Before every memo that reads them (createMemo runs eagerly).
  const runJobs = createMemo(() => new Map([...fetchedJobs()].map(([id, jobs]) => [id, splitAttempts(jobs)])));
  const jobsOf = (runId: string) =>
    runJobs().get(runId) ?? { latest: 1, current: [] as ProviderTreeJob<TJobRaw>[], attempts: [] };
  const attemptKey = (runId: string, number: number) => `${runId}:${number}`;
  const toggleAttempt = (runId: string, number: number) =>
    setExpandedAttempts(prev => toggleInSet(prev, attemptKey(runId, number)));

  const statusMark = (status: string, conclusion: string | null) => statusIcon(categorize(status, conclusion));
  /** A mark under the mouse: its status in words, as the tab's legend says it. */
  const hoverMark = (target: Renderable | null, status: string, conclusion: string | null) =>
    hoverTip(target, { text: runStatusWord(categorize(status, conclusion), props.cancelled ?? "cancelled") });
  /** When the last of these jobs ended: an earlier attempt's age. */
  const lastFinished = (jobs: readonly ProviderTreeJob<TJobRaw>[]) =>
    jobs.reduce<string | null>(
      (latest, job) => (job.completedAt && (!latest || job.completedAt > latest) ? job.completedAt : latest),
      null,
    );

  /**
   * The ages column of runs and earlier attempts. Rows show no times or counts, like the OpenShift tree: a job's and
   * a step's time are in the log viewer.
   */
  const rightInfoWidth = createMemo(() => {
    let max = 0;
    for (const run of props.runs) {
      max = Math.max(max, formatRelativeDate(run.updatedAt).length);
      for (const attempt of jobsOf(run.id).attempts) {
        const finished = lastFinished(attempt.jobs);
        if (finished) max = Math.max(max, formatRelativeDate(finished).length);
      }
    }
    return max;
  });

  /** An open run's copy row: once its jobs are there. */
  const copyShown = (runId: string) => !!props.copyRun && jobsOf(runId).current.length > 0;

  /** Copies a run as JSON: what it needs is read first (`fetching…` beside the row), then `✓ copied` or `✗ not copied`. */
  const copyRun = async (run: ProviderTreeRun<TRaw>) => {
    const copy = props.copyRun;
    if (!copy || copyingRuns().has(run.id)) return;
    const ctrl = new AbortController();
    copyControllers.set(run.id, ctrl);
    setCopyingRuns(prev => new Set([...prev, run.id]));
    setNotCopied(null);
    try {
      const text = await copy.json(run, fetchedJobs().get(run.id) ?? [], ctrl.signal);
      // Neither the clipboard nor the terminal took the text: said so, whatever an earlier copy showed.
      if (!ctrl.signal.aborted && copyToClipboard(text, `copy:${run.id}`) === false) copyFailed(run.id);
    } catch (error) {
      // Stopped (the commit or the repository changed): nothing to say.
      if (!ctrl.signal.aborted && !isAbortError(error)) {
        debugError(props.debugSource, error);
        copyFailed(run.id);
      }
    } finally {
      if (copyControllers.get(run.id) === ctrl) {
        copyControllers.delete(run.id);
        setCopyingRuns(prev => {
          const next = new Set(prev);
          next.delete(run.id);
          return next;
        });
      }
    }
  };

  const flatItems = createMemo((): FlatItem<TRaw, TJobRaw>[] => {
    const expanded = expandedRuns();
    const openAttempts = expandedAttempts();
    const items: FlatItem<TRaw, TJobRaw>[] = [];
    let idx = 0;
    // A disabled reload row stays visible (muted) but leaves the cursor order.
    if (props.onReloadCommit && reloadEnabled()) items.push({ kind: "reload", flatIndex: idx++ });
    for (const run of props.runs) {
      items.push({ kind: "run", run, flatIndex: idx++ });
      if (!expanded.has(run.id)) continue;
      const { current, attempts } = jobsOf(run.id);
      for (const job of current) {
        items.push({ kind: "job", job, run, flatIndex: idx++ });
        for (const note of job.notes ?? []) items.push({ kind: "note", note, job, run, flatIndex: idx++ });
      }
      if (copyShown(run.id)) items.push({ kind: "copy", run, flatIndex: idx++ });
      for (const attempt of attempts) {
        items.push({ kind: "attempt", attempt, run, flatIndex: idx++ });
        if (!openAttempts.has(attemptKey(run.id, attempt.number))) continue;
        for (const job of attempt.jobs) items.push({ kind: "job", job, run, flatIndex: idx++ });
      }
    }
    return items;
  });
  const indexByKey = createMemo(() => new Map(flatItems().map(item => [itemKey(item), item.flatIndex])));
  const flatIndexOf = (key: string) => indexByKey().get(key) ?? -1;
  const isCursoredKey = (key: string) => {
    const idx = flatIndexOf(key);
    return idx >= 0 && props.detailFocused() && props.detailCursorIndex() === idx;
  };

  const clearLoadingRun = (runId: string) =>
    setLoadingRuns(prev => {
      const next = new Set(prev);
      next.delete(runId);
      return next;
    });

  const abortRunFetch = (runId: string) => {
    fetchControllers.get(runId)?.abort();
    fetchControllers.delete(runId);
    clearLoadingRun(runId);
    if (pendingFocusRunId() === runId) setPendingFocusRunId(null);
  };

  const loadJobsForRun = async (run: ProviderTreeRun<TRaw>) => {
    if (loadingRuns().has(run.id)) return;
    const ctrl = new AbortController();
    fetchControllers.set(run.id, ctrl);
    setLoadingRuns(prev => new Set([...prev, run.id]));
    setJobErrors(prev => {
      const next = new Map(prev);
      next.delete(run.id);
      return next;
    });
    try {
      const outcome = await fetchProviderJobs(
        () => props.fetchJobsForRun(run, ctrl.signal),
        ctrl.signal,
        props.debugSource,
      );
      if (fetchControllers.get(run.id) !== ctrl || outcome.kind === "cancelled") return;
      setFetchedJobs(prev => new Map(prev).set(run.id, outcome.jobs));
      setJobErrors(prev => {
        const next = new Map(prev);
        if (outcome.error) next.set(run.id, outcome.error);
        else next.delete(run.id);
        return next;
      });
      setLoadedRuns(prev => {
        const next = new Set(prev);
        if (outcome.error) next.delete(run.id);
        else next.add(run.id);
        return next;
      });
      if (outcome.error || outcome.jobs.length === 0) setPendingFocusRunId(null);
    } finally {
      if (fetchControllers.get(run.id) === ctrl) {
        fetchControllers.delete(run.id);
        clearLoadingRun(run.id);
        // The run changed while this request ran: load once more with the current run.
        if (reloadAfterLoad.delete(run.id) && expandedRuns().has(run.id)) {
          const current = props.runs.find(entry => entry.id === run.id);
          if (current) void loadJobsForRun(current);
        }
      }
    }
  };

  /**
   * The cursor put on a row by the tree itself (a run's failed job, the Dashboard's run), not by a key: it is scrolled
   * into view, as a key's move is, or a short dialog would say what Enter does for a row it doesn't show.
   */
  const focusRow = (index: number) => {
    props.setDetailCursorIndex(index);
    props.navRef?.scrollToCursor?.();
  };

  /** Opens or closes a run; opening one moves the cursor to its first (failed) job, unless `stay`. */
  const toggleRun = (run: ProviderTreeRun<TRaw>, stay = false) => {
    const opening = !expandedRuns().has(run.id);
    const wasFocusedRun = !stay && props.detailCursorIndex() === flatIndexOf(`run:${run.id}`);
    if (!opening) abortRunFetch(run.id);
    setExpandedRuns(prev => toggleInSet(prev, run.id));
    if (opening && !loadedRuns().has(run.id) && !loadingRuns().has(run.id)) {
      if (!stay) setPendingFocusRunId(run.id);
      const initialJobs = props.getInitialJobsForRun?.(run) ?? [];
      if (initialJobs.length > 0 && !fetchedJobs().has(run.id)) {
        setFetchedJobs(prev => new Map(prev).set(run.id, initialJobs));
        if (wasFocusedRun) {
          queueMicrotask(() => {
            // Tracked: a run that arrives later (its commit's data loads after the focus) still gets the cursor, once.
            const jobIdx = flatItems().findIndex(item => item.kind === "job" && item.run.id === run.id);
            if (jobIdx >= 0) focusRow(jobIdx);
          });
        }
      }
      void loadJobsForRun(run);
    }
  };

  /** Completed, with every loaded job and step completed: its jobs and steps cannot change any more. */
  const isSettled = (run: ProviderTreeRun<TRaw>) => {
    const jobs = fetchedJobs().get(run.id) ?? [];
    return (
      run.status === "completed" &&
      jobs.every(job => job.status === "completed" && job.steps.every(step => step.status === "completed")) &&
      (props.jobsFinal?.(jobs) ?? true)
    );
  };

  const reloadCommit = async () => {
    // Expanded runs that failed to load or were still running get fresh jobs and steps too.
    const stale = new Set(props.runs.filter(run => jobErrors().has(run.id) || !isSettled(run)).map(run => run.id));
    await props.onReloadCommit?.();
    await Promise.all(props.runs.filter(run => stale.has(run.id) && expandedRuns().has(run.id)).map(loadJobsForRun));
  };

  // Reload open runs whose status moved or that are still running (e.g. Jenkins stages progress while running).
  const runSignatures = opened.runSignatures;
  createEffect(() => {
    const runs = props.runs;
    untrack(() => {
      for (const run of runs) {
        const signature = `${run.status}:${run.conclusion}:${run.updatedAt}`;
        const previous = runSignatures.get(run.id);
        runSignatures.set(run.id, signature);
        if (previous === undefined || !expandedRuns().has(run.id)) continue;
        if (previous === signature && run.status === "completed") continue;
        if (loadingRuns().has(run.id)) reloadAfterLoad.add(run.id);
        else if (loadedRuns().has(run.id)) void loadJobsForRun(run);
      }
    });
  });

  /** Stops what this tree has running: a tree mounted again (or for another commit) starts its own. */
  const stopLoading = () => {
    for (const ctrl of fetchControllers.values()) ctrl.abort();
    fetchControllers.clear();
    for (const ctrl of copyControllers.values()) ctrl.abort();
    copyControllers.clear();
    setCopyingRuns(new Set<string>());
    setLoadingRuns(new Set<string>());
    setPendingFocusRunId(null);
    reloadAfterLoad.clear();
    rows.clearHover();
  };

  createEffect(() => {
    const key = props.dataKey;
    if (key === previousDataKey) return;
    previousDataKey = key;
    stopLoading();
    setExpandedRuns(new Set<string>());
    setExpandedAttempts(new Set<string>());
    setFetchedJobs(new Map<string, ProviderTreeJob<TJobRaw>[]>());
    setJobErrors(new Map<string, string>());
    setLoadedRuns(new Set<string>());
    opened.dataKey = props.dataKey;
    opened.autoExpandedSignature = null;
    runSignatures.clear();
  });

  onCleanup(stopLoading);
  // Back from another tab or layout: an open run whose jobs had not arrived yet loads them again.
  onMount(() => {
    for (const run of props.runs)
      if (expandedRuns().has(run.id) && !loadedRuns().has(run.id) && !jobErrors().has(run.id)) void loadJobsForRun(run);
  });

  createEffect(() => {
    const runId = pendingFocusRunId();
    if (!runId) return;
    const items = flatItems();
    // Failure first: an opened run puts the cursor on its first failed job, else on its first job.
    const failedIdx = items.findIndex(
      item =>
        item.kind === "job" && item.run.id === runId && categorize(item.job.status, item.job.conclusion) === "fail",
    );
    const jobIdx = failedIdx >= 0 ? failedIdx : items.findIndex(item => item.kind === "job" && item.run.id === runId);
    if (jobIdx < 0) return;
    focusRow(jobIdx);
    setPendingFocusRunId(null);
  });

  // The dashboard's event: its run opens once (closing it sticks), and the focus starts on it once. Opening loads its
  // jobs, so it waits until the event stays selected: browsing past events loads nothing. Jobs already loaded, or the
  // tab's focus, open it at once.
  createEffect(() => {
    const id = props.targetRunId;
    const run = id ? props.runs.find(candidate => candidate.id === id) : undefined;
    if (!id || !run) return;
    const key = `${props.dataKey}\u0000${id}`;
    if (opened.targetOpenedKey === key) return;
    const open = () => {
      opened.targetOpenedKey = key;
      // The cursor stays on the event's own row, the run.
      if (!untrack(expandedRuns).has(id)) untrack(() => toggleRun(run, true));
    };
    if (props.detailFocused() || untrack(fetchedJobs).has(id)) {
      open();
      return;
    }
    const timer = setTimeout(open, props.targetOpenDelayMs ?? TARGET_OPEN_DELAY_MS);
    onCleanup(() => clearTimeout(timer));
  });

  createEffect(() => {
    const id = props.targetRunId;
    if (!id || !props.detailFocused()) return;
    const key = `${props.dataKey}\u0000${id}`;
    if (opened.targetFocusedKey === key) return;
    const index = flatIndexOf(`run:${id}`);
    if (index < 0) return;
    opened.targetFocusedKey = key;
    focusRow(index);
  });

  createEffect(() => {
    if (props.targetRunId || props.openFailedRun === false || !props.detailFocused() || props.runs.length === 0) return;
    const key = props.dataKey;
    if (opened.failureOpenedKey === key) return;
    opened.failureOpenedKey = key;
    const failed = props.runs.find(run => categorize(run.status, run.conclusion) === "fail");
    if (!failed || untrack(expandedRuns).size > 0) return;
    untrack(() => toggleRun(failed));
  });

  createEffect(() => {
    if (!props.autoExpandSingleRun || props.runs.length !== 1) return;
    const run = props.runs[0];
    const signature = `${run.id}:${run.runNumber}`;
    if (opened.autoExpandedSignature === signature || expandedRuns().has(run.id)) return;
    opened.autoExpandedSignature = signature;
    toggleRun(run);
  });

  const activateCurrentItem = () => {
    const item = flatItems()[props.detailCursorIndex()];
    if (!item) return false;
    if (item.kind === "reload") {
      if (reloadEnabled() && !reloadBusy()) void reloadCommit();
    } else if (item.kind === "run") toggleRun(item.run);
    else if (item.kind === "attempt") toggleAttempt(item.run.id, item.attempt.number);
    else if (item.kind === "copy") void copyRun(item.run);
    else if (item.kind === "note") props.onOpenNote?.(item.note, item.job, item.run, jobsOf(item.run.id).current);
    else {
      // ←/→ in the log move between the jobs of the same attempt.
      const split = jobsOf(item.run.id);
      const siblings =
        (item.job.attempt ?? 1) === split.latest
          ? split.current
          : (split.attempts.find(a => a.number === item.job.attempt)?.jobs ?? [item.job]);
      props.onOpenJobAction?.(item.job, item.run, siblings);
    }
    return false;
  };

  const tree = useDetailTree({
    navRef: props.navRef,
    keys: () => flatItems().map(itemKey),
    activate: activateCurrentItem,
    detailCursorIndex: props.detailCursorIndex,
    setDetailCursorIndex: props.setDetailCursorIndex,
  });

  createEffect(() => {
    const item = flatItems()[props.detailCursorIndex()];
    if (!props.detailFocused() || !item) props.setDetailCursorAction(null);
    else if (item.kind === "reload")
      props.setDetailCursorAction(reloadEnabled() && !reloadBusy() ? reloadHint() : null);
    else if (item.kind === "run") props.setDetailCursorAction(expandedRuns().has(item.run.id) ? "collapse" : "expand");
    else if (item.kind === "note") props.setDetailCursorAction(props.onOpenNote ? (props.noteAction ?? "open") : null);
    else if (item.kind === "copy") props.setDetailCursorAction(copyingRuns().has(item.run.id) ? null : "copy");
    else if (item.kind === "attempt")
      props.setDetailCursorAction(
        expandedAttempts().has(attemptKey(item.run.id, item.attempt.number)) ? "collapse" : "expand",
      );
    else props.setDetailCursorAction(props.onOpenJobAction ? "view log" : null);
  });

  useOpenRowShortcut({
    navRef: props.navRef,
    detailFocused: props.detailFocused,
    url: () => {
      const item = flatItems()[props.detailCursorIndex()];
      if (item?.kind === "note") return item.note.url ?? item.job.url;
      if (item?.kind === "attempt") return item.run.url ? `${item.run.url}/attempts/${item.attempt.number}` : null;
      return item?.kind === "run" ? item.run.url : item?.kind === "job" ? item.job.url : null;
    },
    setDetailCursorShortcut: props.setDetailCursorShortcut,
  });

  const statusCell = (status: () => string, conclusion: () => string | null, selectable?: boolean) => (
    <text
      selectable={selectable}
      flexShrink={0}
      width={STATUS_COL_WIDTH}
      wrapMode="none"
      fg={statusColor(t(), categorize(status(), conclusion()))}
      onMouseOver={(event: MouseEvent) => hoverMark(event.target, status(), conclusion())}
      onMouseOut={() => hoverTip(null)}
    >
      {statusMark(status(), conclusion()).padStart(STATUS_COL_WIDTH)}
    </text>
  );

  const placeholderRow = (lead: () => string, content: JSX.Element) => (
    // The reason the jobs did not load (Reload commit retries), like the other placeholders.
    <box flexDirection="row" width="100%">
      <text flexShrink={0} wrapMode="none" fg={t().border}>
        {lead()}└─
      </text>
      <text> </text>
      {content}
    </box>
  );

  const renderJobHead = (
    run: ProviderTreeRun<TRaw>,
    job: ProviderTreeJob<TJobRaw>,
    prefix: () => string,
    withTail: boolean,
  ) => {
    const key = `job:${run.id}:${job.id}`;
    const isJobCursored = () => isCursoredKey(key);
    return (
      <box
        ref={tree.ref(key)}
        {...mouseRow(key, () => flatIndexOf(key))}
        flexDirection="row"
        width="100%"
        backgroundColor={isJobCursored() ? t().backgroundElementActive : hoverBg(key)}
      >
        <text selectable={!props.mouseEnabled} flexShrink={0} wrapMode="none" fg={t().border}>
          {prefix()}
        </text>
        <ScrollingLabel
          selectable={!props.mouseEnabled}
          text={job.name}
          tail={withTail ? job.tail : undefined}
          tailFg={withTail ? t().foregroundMuted : undefined}
          active={isJobCursored()}
          fg={isJobCursored() ? t().accent : t().foreground}
        />
        {statusCell(
          () => job.status,
          () => job.conclusion,
          !props.mouseEnabled,
        )}
      </box>
    );
  };

  return (
    <box flexDirection="column" width="100%" flexGrow={1}>
      <Show when={!!props.onReloadCommit}>
        <ProviderActionRow
          label={reloadLabel()}
          status={reloadBusy() ? (props.reloadBusyText ?? BUSY.fetchingRuns) : ""}
          disabled={!reloadEnabled()}
          cursored={isCursoredKey("reload")}
          mouseEnabled={props.mouseEnabled}
          rows={rows}
          rowKey="reload"
          index={() => flatIndexOf("reload")}
          rowRef={tree.ref("reload")}
        />
      </Show>
      <Show when={props.showSummary !== false}>
        <ProviderSummaryRow label={props.summaryLabel} count={props.runs.length} />
      </Show>
      <For each={props.runs}>
        {(run, runIndexFn) => {
          const runKey = `run:${run.id}`;
          const isExpanded = () => expandedRuns().has(run.id);
          const isLoading = () => loadingRuns().has(run.id);
          const jobs = () => jobsOf(run.id).current;
          const attempts = () => jobsOf(run.id).attempts;
          /** A re-run says which attempt its jobs are from. */
          const runTail = () => (jobsOf(run.id).latest > 1 ? `  attempt ${jobsOf(run.id).latest}` : undefined);
          const jobError = () => jobErrors().get(run.id) ?? null;
          const isCursored = () => isCursoredKey(runKey);
          const runIsLast = () => runIndexFn() === props.runs.length - 1;
          const runLead = () => (runIsLast() ? "   " : "│  ");
          const runTextColor = () =>
            isCursored()
              ? t().accent
              : run.id === props.targetRunId && props.targetColor
                ? props.targetColor
                : t().foreground;

          return (
            <box flexDirection="column" width="100%">
              <box
                ref={tree.ref(runKey)}
                {...mouseRow(runKey, () => flatIndexOf(runKey))}
                flexDirection="row"
                width="100%"
                backgroundColor={isCursored() ? t().backgroundElementActive : hoverBg(runKey)}
              >
                <text selectable={!props.mouseEnabled} flexShrink={0} wrapMode="none" fg={t().border}>
                  {runIsLast() ? "└─ " : "├─ "}
                </text>
                <text
                  selectable={!props.mouseEnabled}
                  flexShrink={0}
                  wrapMode="none"
                  fg={isCursored() ? t().accent : t().foregroundMuted}
                >
                  {isExpanded() ? "▾ " : "▸ "}
                </text>
                <ScrollingLabel
                  selectable={!props.mouseEnabled}
                  text={`${run.label} #${run.runNumber}`}
                  tail={runTail()}
                  tailFg={t().foregroundMuted}
                  active={isCursored()}
                  fg={runTextColor()}
                />
                <box flexShrink={0} width={1} />
                <text
                  selectable={!props.mouseEnabled}
                  flexShrink={0}
                  wrapMode="none"
                  fg={t().foregroundMuted}
                  onMouseOver={(event: MouseEvent) => hoverTip(event.target, { text: formatDateTime(run.updatedAt) })}
                  onMouseOut={() => hoverTip(null)}
                >
                  {formatRelativeDate(run.updatedAt).padStart(rightInfoWidth())}
                </text>
                {statusCell(
                  () => run.status,
                  () => run.conclusion,
                  !props.mouseEnabled,
                )}
              </box>

              <Show when={isExpanded()}>
                <Show when={isLoading() && jobs().length === 0}>
                  {placeholderRow(
                    runLead,
                    <text fg={t().foregroundMuted}>{props.jobsLoadingText ?? BUSY.fetchingJobs}</text>,
                  )}
                </Show>
                <Show when={!isLoading() && jobError()}>
                  {error => placeholderRow(runLead, <ScrollingLabel text={error()} active={false} fg={t().error} />)}
                </Show>
                <Show when={!isLoading() && !jobError() && jobs().length === 0 && (props.noJobsText ?? "")}>
                  {placeholderRow(runLead, <text fg={t().foregroundMuted}>{props.noJobsText}</text>)}
                </Show>
                <For each={jobs()}>
                  {(job, jobIndexFn) => {
                    const jobCat = categorize(job.status, job.conclusion);
                    /** A passed job is one row; a failed or running one lists its steps (where it went wrong). */
                    const steps = () => (jobCat === "fail" || jobCat === "running" ? job.steps : []);
                    // Earlier attempts follow the jobs, so the last job is only last without them.
                    const jobIsLast = () =>
                      jobIndexFn() === jobs().length - 1 && attempts().length === 0 && !copyShown(run.id);
                    const notes = () => job.notes ?? [];
                    /** The lead of the job's children: steps, the notes row, and the notes without one. */
                    const childLead = () => runLead() + (jobIsLast() ? "   " : "│  ");

                    return (
                      <box flexDirection="column" width="100%">
                        {renderJobHead(run, job, () => runLead() + (jobIsLast() ? "└─ " : "├─ "), true)}
                        <Show when={steps().length > 0}>
                          <For each={steps()}>
                            {(step, stepIndexFn) => (
                              <box flexDirection="row" width="100%">
                                <text flexShrink={0} wrapMode="none" fg={t().border}>
                                  {childLead()}
                                  {stepIndexFn() === steps().length - 1 && notes().length === 0 ? "└─ " : "├─ "}
                                </text>
                                <ScrollingLabel text={step.name} active={false} fg={t().foregroundMuted} />
                                {statusCell(
                                  () => step.status,
                                  () => step.conclusion,
                                )}
                              </box>
                            )}
                          </For>
                        </Show>
                        <Show when={notes().length > 0}>
                          <Show when={job.notesLabel}>
                            {label => (
                              <box flexDirection="row" width="100%">
                                <text flexShrink={0} wrapMode="none" fg={t().border}>
                                  {childLead()}└─{" "}
                                </text>
                                <ScrollingLabel text={label()} active={false} fg={t().foregroundMuted} />
                                <text flexShrink={0} width={STATUS_COL_WIDTH} wrapMode="none">
                                  {" ".repeat(STATUS_COL_WIDTH)}
                                </text>
                              </box>
                            )}
                          </Show>
                          <For each={notes()}>
                            {(note, noteIndexFn) => {
                              const key = `note:${run.id}:${job.id}:${note.id}`;
                              const isNoteCursored = () => isCursoredKey(key);
                              return (
                                <box
                                  ref={tree.ref(key)}
                                  {...mouseRow(key, () => flatIndexOf(key))}
                                  flexDirection="row"
                                  width="100%"
                                  backgroundColor={isNoteCursored() ? t().backgroundElementActive : hoverBg(key)}
                                >
                                  <text selectable={!props.mouseEnabled} flexShrink={0} wrapMode="none" fg={t().border}>
                                    {childLead() + (job.notesLabel ? "   " : "")}
                                    {noteIndexFn() === notes().length - 1 ? "└─ " : "├─ "}
                                  </text>
                                  <Show when={props.noteMarks !== false}>
                                    <text
                                      selectable={!props.mouseEnabled}
                                      flexShrink={0}
                                      wrapMode="none"
                                      fg={note.mark === "fail" ? t().error : t().warning}
                                    >
                                      {note.mark === "fail" ? "✗ " : "! "}
                                    </text>
                                  </Show>
                                  <ScrollingLabel
                                    selectable={!props.mouseEnabled}
                                    text={note.text}
                                    active={isNoteCursored()}
                                    fg={isNoteCursored() ? t().accent : t().foreground}
                                  />
                                  <text flexShrink={0} width={STATUS_COL_WIDTH} wrapMode="none">
                                    {" ".repeat(STATUS_COL_WIDTH)}
                                  </text>
                                </box>
                              );
                            }}
                          </For>
                        </Show>
                      </box>
                    );
                  }}
                </For>
                <Show when={copyShown(run.id) && props.copyRun}>
                  {copy => {
                    const key = `copy:${run.id}`;
                    const isCopyCursored = () => isCursoredKey(key);
                    return (
                      <box
                        ref={tree.ref(key)}
                        {...mouseRow(key, () => flatIndexOf(key))}
                        flexDirection="row"
                        width="100%"
                        backgroundColor={isCopyCursored() ? t().backgroundElementActive : hoverBg(key)}
                      >
                        <text selectable={!props.mouseEnabled} flexShrink={0} wrapMode="none" fg={t().border}>
                          {runLead()}
                          {attempts().length === 0 ? "└─ " : "├─ "}
                        </text>
                        <ScrollingLabel
                          selectable={!props.mouseEnabled}
                          text={copy().label}
                          active={isCopyCursored()}
                          fg={isCopyCursored() ? t().accent : t().foreground}
                        />
                        <Show when={copyingRuns().has(run.id)}>
                          <text
                            selectable={!props.mouseEnabled}
                            flexShrink={0}
                            fg={t().foregroundMuted}
                            wrapMode="none"
                          >
                            {BUSY.fetching}
                          </text>
                        </Show>
                        <Show when={copiedId() === key && notCopied() !== run.id}>
                          <CopiedBadge selectable={!props.mouseEnabled} />
                        </Show>
                        <Show when={notCopied() === run.id}>
                          <NotCopiedBadge selectable={!props.mouseEnabled} />
                        </Show>
                      </box>
                    );
                  }}
                </Show>
                <For each={attempts()}>
                  {(attempt, attemptIndexFn) => {
                    const key = `attempt:${run.id}:${attempt.number}`;
                    const isAttemptCursored = () => isCursoredKey(key);
                    const isOpen = () => expandedAttempts().has(attemptKey(run.id, attempt.number));
                    const isLastAttempt = () => attemptIndexFn() === attempts().length - 1;
                    const childLead = () => runLead() + (isLastAttempt() ? "   " : "│  ");
                    const status = () => attemptStatus(attempt.jobs);
                    const finished = () => lastFinished(attempt.jobs);
                    return (
                      <box flexDirection="column" width="100%">
                        <box
                          ref={tree.ref(key)}
                          {...mouseRow(key, () => flatIndexOf(key))}
                          flexDirection="row"
                          width="100%"
                          backgroundColor={isAttemptCursored() ? t().backgroundElementActive : hoverBg(key)}
                        >
                          <text selectable={!props.mouseEnabled} flexShrink={0} wrapMode="none" fg={t().border}>
                            {runLead()}
                            {isLastAttempt() ? "└─ " : "├─ "}
                          </text>
                          <text
                            selectable={!props.mouseEnabled}
                            flexShrink={0}
                            wrapMode="none"
                            fg={isAttemptCursored() ? t().accent : t().foregroundMuted}
                          >
                            {isOpen() ? "▾ " : "▸ "}
                          </text>
                          <ScrollingLabel
                            selectable={!props.mouseEnabled}
                            text={`attempt ${attempt.number}`}
                            active={isAttemptCursored()}
                            fg={isAttemptCursored() ? t().accent : t().foreground}
                          />
                          <text
                            selectable={!props.mouseEnabled}
                            flexShrink={0}
                            wrapMode="none"
                            fg={t().foregroundMuted}
                            onMouseOver={(event: MouseEvent) => {
                              const at = finished();
                              hoverTip(event.target, at ? { text: formatDateTime(at) } : null);
                            }}
                            onMouseOut={() => hoverTip(null)}
                          >
                            {(finished() ? formatRelativeDate(finished() ?? "") : "").padStart(rightInfoWidth())}
                          </text>
                          {statusCell(
                            () => status().status,
                            () => status().conclusion,
                            !props.mouseEnabled,
                          )}
                        </box>
                        <Show when={isOpen()}>
                          <For each={attempt.jobs}>
                            {(job, jobIndexFn) =>
                              renderJobHead(
                                run,
                                job,
                                () => childLead() + (jobIndexFn() === attempt.jobs.length - 1 ? "└─ " : "├─ "),
                                false,
                              )
                            }
                          </For>
                        </Show>
                      </box>
                    );
                  }}
                </For>
              </Show>
            </box>
          );
        }}
      </For>
    </box>
  );
}
