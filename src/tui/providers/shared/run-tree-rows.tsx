import type { MouseEvent, Renderable } from "@opentui/core";
import { For, type JSX, Show } from "solid-js";
import {
  type AttemptGroup,
  attemptStatus,
  lastFinished,
  type ProviderTreeJob,
  type ProviderTreeRun,
} from "../../../core/ci/run-tree";
import { categorize } from "../../../core/status";
import { CopiedBadge, NotCopiedBadge } from "../../components/copied-badge";
import { type CancelledWord, runStatusWord } from "../../components/detail-legend";
import { useHoverTip } from "../../components/hover-tip";
import { ScrollingLabel } from "../../components/scrolling-label";
import { useT } from "../../hooks/use-t";
import { BUSY } from "../../utils/busy-text";
import { formatDateTime, formatRelativeDate } from "../../utils/date";
import { statusColor } from "../../utils/status-color";
import { statusIcon } from "../../utils/status-icon";
import type { useDetailRowMouse } from "./detail-rows";
import { rowKey } from "./run-tree-model";

const STATUS_COL_WIDTH = 2;

/** What every row of the tree reads: which row has the cursor, the mouse, and the columns they share. */
export interface RunTreeRowContext {
  /** Text can be selected only while the mouse is off (a dialog open over the tree). */
  mouseEnabled: () => boolean | undefined;
  isCursored: (key: string) => boolean;
  indexOf: (key: string) => number;
  /** Each row's box, so the tree can scroll it into view. */
  ref: (key: string) => (el: Renderable) => void;
  rows: ReturnType<typeof useDetailRowMouse>;
  /** The ages column of runs and earlier attempts. */
  ageWidth: () => number;
  /** How a stopped run's mark reads under the mouse, as the tab's legend says it. */
  cancelled: () => CancelledWord;
}

/** A row the cursor can be on: lit while it is, lighter under the mouse. */
function CursorRow(props: Readonly<{ ctx: RunTreeRowContext; rowKey: string; children: JSX.Element }>) {
  const t = useT();
  return (
    <box
      ref={props.ctx.ref(props.rowKey)}
      {...props.ctx.rows.mouseRow(props.rowKey, () => props.ctx.indexOf(props.rowKey))}
      flexDirection="row"
      width="100%"
      backgroundColor={
        props.ctx.isCursored(props.rowKey) ? t().backgroundElementActive : props.ctx.rows.hoverBg(props.rowKey)
      }
    >
      {props.children}
    </box>
  );
}

/** The tree's lines before a row (`│  ├─ `). */
function Lead(props: Readonly<{ ctx?: RunTreeRowContext; children: JSX.Element }>) {
  const t = useT();
  return (
    <text selectable={props.ctx ? !props.ctx.mouseEnabled() : undefined} flexShrink={0} wrapMode="none" fg={t().border}>
      {props.children}
    </text>
  );
}

/** A status's mark, its word under the mouse as the tab's legend says it. */
export function StatusCell(
  props: Readonly<{ status: string; conclusion: string | null; cancelled: CancelledWord; selectable?: boolean }>,
) {
  const t = useT();
  const hoverTip = useHoverTip();
  const category = () => categorize(props.status, props.conclusion);
  return (
    <text
      selectable={props.selectable}
      flexShrink={0}
      width={STATUS_COL_WIDTH}
      wrapMode="none"
      fg={statusColor(t(), category())}
      onMouseOver={(event: MouseEvent) => hoverTip(event.target, { text: runStatusWord(category(), props.cancelled) })}
      onMouseOut={() => hoverTip(null)}
    >
      {statusIcon(category()).padStart(STATUS_COL_WIDTH)}
    </text>
  );
}

/** An age, its date and time under the mouse. */
function Age(props: Readonly<{ ctx: RunTreeRowContext; at: string | null }>) {
  const t = useT();
  const hoverTip = useHoverTip();
  return (
    <text
      selectable={!props.ctx.mouseEnabled()}
      flexShrink={0}
      wrapMode="none"
      fg={t().foregroundMuted}
      onMouseOver={(event: MouseEvent) => hoverTip(event.target, props.at ? { text: formatDateTime(props.at) } : null)}
      onMouseOut={() => hoverTip(null)}
    >
      {(props.at ? formatRelativeDate(props.at) : "").padStart(props.ctx.ageWidth())}
    </text>
  );
}

/** Why an open run shows no jobs (being read, not read, none), like the other placeholders. */
export function PlaceholderRow(props: Readonly<{ lead: string; children: JSX.Element }>) {
  return (
    <box flexDirection="row" width="100%">
      <Lead>{props.lead}└─</Lead>
      <text> </text>
      {props.children}
    </box>
  );
}

/** A run: `▸`/`▾`, its name and number (a re-run's attempt after it), its age and its mark. */
export function RunRow<TRaw>(
  props: Readonly<{
    ctx: RunTreeRowContext;
    run: ProviderTreeRun<TRaw>;
    last: boolean;
    open: boolean;
    tail?: string;
    /** The Dashboard's run: its name in the event's colour. */
    color?: string;
  }>,
) {
  const t = useT();
  const key = () => rowKey.run(props.run.id);
  const cursored = () => props.ctx.isCursored(key());
  return (
    <CursorRow ctx={props.ctx} rowKey={key()}>
      <Lead ctx={props.ctx}>{props.last ? "└─ " : "├─ "}</Lead>
      <text
        selectable={!props.ctx.mouseEnabled()}
        flexShrink={0}
        wrapMode="none"
        fg={cursored() ? t().accent : t().foregroundMuted}
      >
        {props.open ? "▾ " : "▸ "}
      </text>
      <ScrollingLabel
        selectable={!props.ctx.mouseEnabled()}
        text={`${props.run.label} #${props.run.runNumber}`}
        tail={props.tail}
        tailFg={t().foregroundMuted}
        active={cursored()}
        fg={cursored() ? t().accent : (props.color ?? t().foreground)}
      />
      <box flexShrink={0} width={1} />
      <Age ctx={props.ctx} at={props.run.updatedAt} />
      <StatusCell
        status={props.run.status}
        conclusion={props.run.conclusion}
        cancelled={props.ctx.cancelled()}
        selectable={!props.ctx.mouseEnabled()}
      />
    </CursorRow>
  );
}

/** A job's own row: its name (and what it adds after it, `withTail`) and its mark. */
export function JobHeadRow<TRaw, TJobRaw>(
  props: Readonly<{
    ctx: RunTreeRowContext;
    run: ProviderTreeRun<TRaw>;
    job: ProviderTreeJob<TJobRaw>;
    lead: string;
    withTail: boolean;
  }>,
) {
  const t = useT();
  const key = () => rowKey.job(props.run.id, props.job.id);
  const cursored = () => props.ctx.isCursored(key());
  return (
    <CursorRow ctx={props.ctx} rowKey={key()}>
      <Lead ctx={props.ctx}>{props.lead}</Lead>
      <ScrollingLabel
        selectable={!props.ctx.mouseEnabled()}
        text={props.job.name}
        tail={props.withTail ? props.job.tail : undefined}
        tailFg={props.withTail ? t().foregroundMuted : undefined}
        active={cursored()}
        fg={cursored() ? t().accent : t().foreground}
      />
      <StatusCell
        status={props.job.status}
        conclusion={props.job.conclusion}
        cancelled={props.ctx.cancelled()}
        selectable={!props.ctx.mouseEnabled()}
      />
    </CursorRow>
  );
}

/**
 * A job of the latest attempt: its row, then a failed or running one's steps (where it went wrong), then its notes,
 * under their heading when it has one. A passed job is one row.
 */
export function JobRows<TRaw, TJobRaw>(
  props: Readonly<{
    ctx: RunTreeRowContext;
    run: ProviderTreeRun<TRaw>;
    job: ProviderTreeJob<TJobRaw>;
    /** The run's lead, and whether nothing of the run follows this job. */
    runLead: string;
    last: boolean;
    /** When false, notes leave out their `✗`/`!` (Jenkins: every listed test failed). */
    noteMarks: boolean;
  }>,
) {
  const t = useT();
  const category = () => categorize(props.job.status, props.job.conclusion);
  const steps = () => (category() === "fail" || category() === "running" ? props.job.steps : []);
  const notes = () => props.job.notes ?? [];
  /** The lead of the job's children: steps, the notes' heading, and the notes without one. */
  const childLead = () => props.runLead + (props.last ? "   " : "│  ");
  return (
    <box flexDirection="column" width="100%">
      <JobHeadRow
        ctx={props.ctx}
        run={props.run}
        job={props.job}
        lead={props.runLead + (props.last ? "└─ " : "├─ ")}
        withTail
      />
      <For each={steps()}>
        {(step, at) => (
          <box flexDirection="row" width="100%">
            <Lead>
              {childLead()}
              {at() === steps().length - 1 && notes().length === 0 ? "└─ " : "├─ "}
            </Lead>
            <ScrollingLabel text={step.name} active={false} fg={t().foregroundMuted} />
            <StatusCell status={step.status} conclusion={step.conclusion} cancelled={props.ctx.cancelled()} />
          </box>
        )}
      </For>
      <Show when={notes().length > 0}>
        <Show when={props.job.notesLabel}>
          {label => (
            <box flexDirection="row" width="100%">
              <Lead>{childLead()}└─ </Lead>
              <ScrollingLabel text={label()} active={false} fg={t().foregroundMuted} />
              <text flexShrink={0} width={STATUS_COL_WIDTH} wrapMode="none">
                {" ".repeat(STATUS_COL_WIDTH)}
              </text>
            </box>
          )}
        </Show>
        <For each={notes()}>
          {(note, at) => {
            const key = rowKey.note(props.run.id, props.job.id, note.id);
            const cursored = () => props.ctx.isCursored(key);
            return (
              <CursorRow ctx={props.ctx} rowKey={key}>
                <Lead ctx={props.ctx}>
                  {childLead() + (props.job.notesLabel ? "   " : "")}
                  {at() === notes().length - 1 ? "└─ " : "├─ "}
                </Lead>
                <Show when={props.noteMarks}>
                  <text
                    selectable={!props.ctx.mouseEnabled()}
                    flexShrink={0}
                    wrapMode="none"
                    fg={note.mark === "fail" ? t().error : t().warning}
                  >
                    {note.mark === "fail" ? "✗ " : "! "}
                  </text>
                </Show>
                <ScrollingLabel
                  selectable={!props.ctx.mouseEnabled()}
                  text={note.text}
                  active={cursored()}
                  fg={cursored() ? t().accent : t().foreground}
                />
                <text flexShrink={0} width={STATUS_COL_WIDTH} wrapMode="none">
                  {" ".repeat(STATUS_COL_WIDTH)}
                </text>
              </CursorRow>
            );
          }}
        </For>
      </Show>
    </box>
  );
}

/** The row that copies an open run as JSON: `fetching…` while it reads, then `✓ copied` or `✗ not copied`. */
export function CopyRow<TRaw>(
  props: Readonly<{
    ctx: RunTreeRowContext;
    run: ProviderTreeRun<TRaw>;
    label: string;
    lead: string;
    copying: boolean;
    copied: boolean;
    notCopied: boolean;
  }>,
) {
  const t = useT();
  const key = () => rowKey.copy(props.run.id);
  const cursored = () => props.ctx.isCursored(key());
  return (
    <CursorRow ctx={props.ctx} rowKey={key()}>
      <Lead ctx={props.ctx}>{props.lead}</Lead>
      <ScrollingLabel
        selectable={!props.ctx.mouseEnabled()}
        text={props.label}
        active={cursored()}
        fg={cursored() ? t().accent : t().foreground}
      />
      <Show when={props.copying}>
        <text selectable={!props.ctx.mouseEnabled()} flexShrink={0} fg={t().foregroundMuted} wrapMode="none">
          {BUSY.fetching}
        </text>
      </Show>
      <Show when={props.copied && !props.notCopied}>
        <CopiedBadge selectable={!props.ctx.mouseEnabled()} />
      </Show>
      <Show when={props.notCopied}>
        <NotCopiedBadge selectable={!props.ctx.mouseEnabled()} />
      </Show>
    </CursorRow>
  );
}

/** An earlier attempt of a re-run: `attempt N`, when its last job ended and its status, its jobs while it is open. */
export function AttemptRows<TRaw, TJobRaw>(
  props: Readonly<{
    ctx: RunTreeRowContext;
    run: ProviderTreeRun<TRaw>;
    attempt: AttemptGroup<TJobRaw>;
    runLead: string;
    last: boolean;
    open: boolean;
  }>,
) {
  const t = useT();
  const key = () => rowKey.attempt(props.run.id, props.attempt.number);
  const cursored = () => props.ctx.isCursored(key());
  const childLead = () => props.runLead + (props.last ? "   " : "│  ");
  const status = () => attemptStatus(props.attempt.jobs);
  return (
    <box flexDirection="column" width="100%">
      <CursorRow ctx={props.ctx} rowKey={key()}>
        <Lead ctx={props.ctx}>
          {props.runLead}
          {props.last ? "└─ " : "├─ "}
        </Lead>
        <text
          selectable={!props.ctx.mouseEnabled()}
          flexShrink={0}
          wrapMode="none"
          fg={cursored() ? t().accent : t().foregroundMuted}
        >
          {props.open ? "▾ " : "▸ "}
        </text>
        <ScrollingLabel
          selectable={!props.ctx.mouseEnabled()}
          text={`attempt ${props.attempt.number}`}
          active={cursored()}
          fg={cursored() ? t().accent : t().foreground}
        />
        <Age ctx={props.ctx} at={lastFinished(props.attempt.jobs)} />
        <StatusCell
          status={status().status}
          conclusion={status().conclusion}
          cancelled={props.ctx.cancelled()}
          selectable={!props.ctx.mouseEnabled()}
        />
      </CursorRow>
      <Show when={props.open}>
        <For each={props.attempt.jobs}>
          {(job, at) => (
            <JobHeadRow
              ctx={props.ctx}
              run={props.run}
              job={job}
              lead={childLead() + (at() === props.attempt.jobs.length - 1 ? "└─ " : "├─ ")}
              withTail={false}
            />
          )}
        </For>
      </Show>
    </box>
  );
}
