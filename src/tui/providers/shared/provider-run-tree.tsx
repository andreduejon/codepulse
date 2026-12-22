import { createEffect, createMemo, createSignal, For, onCleanup, Show, untrack } from "solid-js";
import {
  lastFinished,
  type ProviderTreeJob,
  type ProviderTreeJobFetchResult,
  type ProviderTreeNote,
  type ProviderTreeRun,
  siblingJobs,
} from "../../../core/ci/run-tree";
import type { CopyCommand } from "../../../core/copy-prompts";
import type { DebugEventSource } from "../../../core/debug-events";
import { categorize } from "../../../core/status";
import type { CancelledWord } from "../../components/detail-legend";
import { ScrollingLabel } from "../../components/scrolling-label";
import { createRememberedSignal } from "../../hooks/detail-memory";
import { useCopyPrompt } from "../../hooks/use-copy-prompt";
import { useT } from "../../hooks/use-t";
import { BUSY } from "../../utils/busy-text";
import { formatRelativeDate } from "../../utils/date";
import { ProviderActionRow, ProviderSummaryRow, useDetailRowMouse } from "./detail-rows";
import { type DetailTabNavProps, toggleInSet, useDetailTree } from "./detail-tree";
import { useOpenRowShortcut } from "./open-row";
import {
  attemptKey,
  copyRowShown,
  firstJobIndex,
  type RunTreeItem,
  rowKey,
  rowUrl,
  runTreeItemKey,
  runTreeItems,
} from "./run-tree-model";
import { AttemptRows, CopyRow, JobRows, PlaceholderRow, RunRow, type RunTreeRowContext } from "./run-tree-rows";
import { useCopyRun } from "./use-copy-run";
import { useRunJobs } from "./use-run-jobs";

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

/** How long the dashboard's event stays selected before its run opens (and loads its jobs) on its own. */
const TARGET_OPEN_DELAY_MS = 400;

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
  /** The footer's verb for Enter on a job's row, null when Enter does nothing there: `view log` when not given. */
  jobAction?: (job: ProviderTreeJob<TJobRaw>) => string | null;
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
   * `jobsError` is why the jobs may be only some of them (a later page failed), null when they are all.
   */
  copyRun?: {
    /** Which copy it is (`Copy run as JSON`): its label, and the prompt it carries. */
    copy: CopyCommand;
    json: (
      run: ProviderTreeRun<TRaw>,
      jobs: ProviderTreeJob<TJobRaw>[],
      signal: AbortSignal,
      jobsError: string | null,
    ) => Promise<string>;
  };
}

/**
 * A CI provider's runs as a tree (GitHub's Actions tab, Jenkins' Builds tab): Reload commit, a count, each run, and
 * under an open run its jobs (a failed or running one's steps and notes), the copy row and its earlier attempts. A
 * failed run opens on its own as the tab gets focus, the cursor on its failed job. The rows and their keys are
 * `run-tree-model.ts`, the loading `use-run-jobs.ts`, the drawing `run-tree-rows.tsx`.
 */
export function ProviderRunTree<TRaw, TJobRaw>(props: Readonly<ProviderRunTreeProps<TRaw, TJobRaw>>) {
  const t = useT();
  // What the user opened and what loaded for it, per commit: kept in the memory when there is one.
  const dataKey = () => props.dataKey;
  const remember = <T,>(key: string, initial: () => T) => createRememberedSignal(props.memory, key, dataKey, initial);
  const [expandedRuns, setExpandedRuns] = remember("expandedRuns", () => new Set<string>());
  /** Open earlier attempts, as `runId:number`. */
  const [expandedAttempts, setExpandedAttempts] = remember("expandedAttempts", () => new Set<string>());
  /** Which commit already had its failed run opened, the single run opened, and each run's last seen status. */
  const opened = props.memory?.("opened", newOpenedMemory) ?? newOpenedMemory();
  if (opened.dataKey !== props.dataKey) {
    opened.dataKey = props.dataKey;
    opened.autoExpandedSignature = null;
    opened.runSignatures.clear();
  }
  /** The run whose jobs the cursor goes to once they are there: the one opened last. */
  const [pendingFocusRunId, setPendingFocusRunId] = createSignal<string | null>(null);
  /** Only the run waited on: another run's request that brings nothing leaves it waiting. */
  const forgetFocus = (runId: string) => {
    if (untrack(pendingFocusRunId) === runId) setPendingFocusRunId(null);
  };
  let previousDataKey = props.dataKey;
  const runJobs = useRunJobs<TRaw, TJobRaw>({
    remember,
    runs: () => props.runs,
    fetchJobs: (run, signal) => props.fetchJobsForRun(run, signal),
    debugSource: () => props.debugSource,
    isOpen: runId => expandedRuns().has(runId),
    jobsFinal: list => props.jobsFinal?.(list) ?? true,
    signatures: opened.runSignatures,
    onNothing: forgetFocus,
    onAbort: forgetFocus,
  });
  const { loader, jobsOf } = runJobs;
  const copies = useCopyRun({ debugSource: () => props.debugSource });
  const addPrompt = useCopyPrompt();

  const reloadEnabled = () => props.reloadEnabled !== false && !!props.onReloadCommit;
  const reloadBusy = () => !!props.reloadBusy;
  const reloadLabel = () => props.reloadLabel ?? "Reload commit";
  const reloadHint = () => (reloadLabel() === "Load commit" ? "load" : "reload");

  const rows = useDetailRowMouse({
    mouseEnabled: () => props.mouseEnabled,
    onMouseFocus: props.onMouseFocus,
    setDetailCursorIndex: props.setDetailCursorIndex,
    activate: () => activateCurrentItem(),
    inert: key => key === rowKey.reload && (!reloadEnabled() || reloadBusy()),
  });

  const toggleAttempt = (runId: string, number: number) =>
    setExpandedAttempts(prev => toggleInSet(prev, attemptKey(runId, number)));
  /** The ages column of runs and earlier attempts: a job's and a step's time are in the log viewer. */
  const ageWidth = createMemo(() => {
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
  const copyShown = (runId: string) => copyRowShown(!!props.copyRun, jobsOf(runId).current);
  const copyRun = (run: ProviderTreeRun<TRaw>) => {
    const copy = props.copyRun;
    if (copy)
      void copies.copy(run.id, rowKey.copy(run.id), async signal => {
        // Its jobs being read again (the run moved on): the copy waits for them, so the run and its jobs agree.
        await runJobs.settled(run.id, signal);
        const current = untrack(() => props.runs.find(candidate => candidate.id === run.id)) ?? run;
        const json = await copy.json(
          current,
          untrack(runJobs.fetchedJobs).get(run.id) ?? [],
          signal,
          untrack(runJobs.jobErrors).get(run.id) ?? null,
        );
        return addPrompt(copy.copy, json);
      });
  };

  const flatItems = createMemo((): RunTreeItem<TRaw, TJobRaw>[] =>
    runTreeItems({
      runs: props.runs,
      // A disabled reload row stays visible (muted) but leaves the cursor order.
      reload: !!props.onReloadCommit && reloadEnabled(),
      expandedRuns: expandedRuns(),
      expandedAttempts: expandedAttempts(),
      jobsOf,
      canCopy: !!props.copyRun,
    }),
  );
  const indexByKey = createMemo(() => new Map(flatItems().map(item => [runTreeItemKey(item), item.flatIndex])));
  const flatIndexOf = (key: string) => indexByKey().get(key) ?? -1;
  const isCursoredKey = (key: string) => {
    const idx = flatIndexOf(key);
    return idx >= 0 && props.detailFocused() && props.detailCursorIndex() === idx;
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
    const wasFocusedRun = !stay && props.detailCursorIndex() === flatIndexOf(rowKey.run(run.id));
    if (!opening) loader.abort(run.id);
    setExpandedRuns(prev => toggleInSet(prev, run.id));
    if (opening && !loader.has(run.id)) {
      if (!stay) setPendingFocusRunId(run.id);
      if (loader.seed(run.id, props.getInitialJobsForRun?.(run) ?? []) && wasFocusedRun) {
        queueMicrotask(() => {
          // Tracked: a run that arrives later (its commit's data loads after the focus) still gets the cursor, once.
          const jobIdx = flatItems().findIndex(item => item.kind === "job" && item.run.id === run.id);
          if (jobIdx >= 0) focusRow(jobIdx);
        });
      }
      void loader.load(run);
    }
  };

  let closed = false;
  onCleanup(() => {
    closed = true;
  });
  const reloadCommit = async () => {
    // Expanded runs that failed to load or were still running get fresh jobs and steps too.
    const stale = loader.unsettled(props.runs);
    const key = props.dataKey;
    await props.onReloadCommit?.();
    // Closed or on another commit meanwhile: a read started now shows nowhere, and nothing would stop it.
    if (closed || props.dataKey !== key) return;
    await Promise.all(props.runs.filter(run => stale.has(run.id) && expandedRuns().has(run.id)).map(loader.load));
  };

  // Another commit: what this tree had running stops, and nothing of the last commit's is kept.
  createEffect(() => {
    const key = props.dataKey;
    if (key === previousDataKey) return;
    previousDataKey = key;
    loader.reset();
    copies.stop();
    setPendingFocusRunId(null);
    rows.clearHover();
    setExpandedRuns(new Set<string>());
    setExpandedAttempts(new Set<string>());
    opened.dataKey = props.dataKey;
    opened.autoExpandedSignature = null;
    opened.runSignatures.clear();
    // What was opened is gone with the last commit: back on one seen before, its failed run opens again.
    opened.failureOpenedKey = null;
  });

  createEffect(() => {
    const runId = pendingFocusRunId();
    if (!runId) return;
    // Failure first: an opened run puts the cursor on its first failed job, else on its first job.
    const jobIdx = firstJobIndex(flatItems(), runId);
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
    if (props.detailFocused() || untrack(runJobs.fetchedJobs).has(id)) {
      open();
      return;
    }
    const timer = setTimeout(open, props.targetOpenDelayMs ?? TARGET_OPEN_DELAY_MS);
    onCleanup(() => clearTimeout(timer));
  });

  createEffect(() => {
    const id = props.targetRunId;
    // Left (←): coming back starts on the event's run again, as the first time.
    if (!props.detailFocused()) {
      opened.targetFocusedKey = null;
      return;
    }
    if (!id) return;
    const key = `${props.dataKey}\u0000${id}`;
    if (opened.targetFocusedKey === key) return;
    const index = flatIndexOf(rowKey.run(id));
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
    else if (item.kind === "copy") copyRun(item.run);
    else if (item.kind === "note") props.onOpenNote?.(item.note, item.job, item.run, jobsOf(item.run.id).current);
    // ←/→ in the log move between the jobs of the same attempt.
    else props.onOpenJobAction?.(item.job, item.run, siblingJobs(jobsOf(item.run.id), item.job));
    return false;
  };

  const tree = useDetailTree({
    navRef: props.navRef,
    keys: () => flatItems().map(runTreeItemKey),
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
    else if (item.kind === "copy") props.setDetailCursorAction(copies.copying(item.run.id) ? null : "copy");
    else if (item.kind === "attempt")
      props.setDetailCursorAction(
        expandedAttempts().has(attemptKey(item.run.id, item.attempt.number)) ? "collapse" : "expand",
      );
    else if (!props.onOpenJobAction) props.setDetailCursorAction(null);
    else props.setDetailCursorAction(props.jobAction ? props.jobAction(item.job) : "view log");
  });

  useOpenRowShortcut({
    navRef: props.navRef,
    detailFocused: props.detailFocused,
    url: () => rowUrl(flatItems()[props.detailCursorIndex()]),
    setDetailCursorShortcut: props.setDetailCursorShortcut,
  });

  const ctx: RunTreeRowContext = {
    mouseEnabled: () => props.mouseEnabled,
    isCursored: isCursoredKey,
    indexOf: flatIndexOf,
    ref: tree.ref,
    rows,
    ageWidth,
    cancelled: () => props.cancelled ?? "cancelled",
  };

  return (
    <box flexDirection="column" width="100%" flexGrow={1}>
      <Show when={!!props.onReloadCommit}>
        <ProviderActionRow
          label={reloadLabel()}
          status={reloadBusy() ? (props.reloadBusyText ?? BUSY.fetchingRuns) : ""}
          disabled={!reloadEnabled()}
          cursored={isCursoredKey(rowKey.reload)}
          mouseEnabled={props.mouseEnabled}
          rows={rows}
          rowKey={rowKey.reload}
          index={() => flatIndexOf(rowKey.reload)}
          rowRef={tree.ref(rowKey.reload)}
        />
      </Show>
      <Show when={props.showSummary !== false}>
        <ProviderSummaryRow label={props.summaryLabel} count={props.runs.length} />
      </Show>
      <For each={props.runs}>
        {(run, runIndex) => {
          const open = () => expandedRuns().has(run.id);
          const loading = () => runJobs.loadingRuns().has(run.id);
          const current = () => jobsOf(run.id).current;
          const attempts = () => jobsOf(run.id).attempts;
          const jobError = () => runJobs.jobErrors().get(run.id) ?? null;
          const last = () => runIndex() === props.runs.length - 1;
          const runLead = () => (last() ? "   " : "│  ");
          return (
            <box flexDirection="column" width="100%">
              <RunRow
                ctx={ctx}
                run={run}
                last={last()}
                open={open()}
                // A re-run says which attempt its jobs are from.
                tail={jobsOf(run.id).latest > 1 ? `  attempt ${jobsOf(run.id).latest}` : undefined}
                color={run.id === props.targetRunId ? props.targetColor : undefined}
              />
              <Show when={open()}>
                <Show when={loading() && current().length === 0}>
                  <PlaceholderRow lead={runLead()}>
                    <text fg={t().foregroundMuted}>{props.jobsLoadingText ?? BUSY.fetchingJobs}</text>
                  </PlaceholderRow>
                </Show>
                {/* The reason the jobs did not load: Reload commit retries. */}
                <Show when={!loading() && jobError()}>
                  {error => (
                    <PlaceholderRow lead={runLead()}>
                      <ScrollingLabel text={error()} active={false} fg={t().error} />
                    </PlaceholderRow>
                  )}
                </Show>
                <Show when={!loading() && !jobError() && current().length === 0 && (props.noJobsText ?? "")}>
                  <PlaceholderRow lead={runLead()}>
                    <text fg={t().foregroundMuted}>{props.noJobsText}</text>
                  </PlaceholderRow>
                </Show>
                <For each={current()}>
                  {(job, at) => (
                    <JobRows
                      ctx={ctx}
                      run={run}
                      job={job}
                      runLead={runLead()}
                      // Earlier attempts and the copy row follow the jobs, so the last job is only last without them.
                      last={at() === current().length - 1 && attempts().length === 0 && !copyShown(run.id)}
                      noteMarks={props.noteMarks !== false}
                    />
                  )}
                </For>
                <Show when={copyShown(run.id) && props.copyRun}>
                  {copy => (
                    <CopyRow
                      ctx={ctx}
                      run={run}
                      label={copy().copy.label}
                      lead={runLead() + (attempts().length === 0 ? "└─ " : "├─ ")}
                      copying={copies.copying(run.id)}
                      copied={copies.copied(rowKey.copy(run.id))}
                      notCopied={copies.notCopied(run.id)}
                    />
                  )}
                </Show>
                <For each={attempts()}>
                  {(attempt, at) => (
                    <AttemptRows
                      ctx={ctx}
                      run={run}
                      attempt={attempt}
                      runLead={runLead()}
                      last={at() === attempts().length - 1}
                      open={expandedAttempts().has(attemptKey(run.id, attempt.number))}
                    />
                  )}
                </For>
              </Show>
            </box>
          );
        }}
      </For>
    </box>
  );
}
