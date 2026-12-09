/**
 * The dashboard's events: what each provider did for an app, one event per commit, run, build or scan, at the time it
 * happened. `dashboardRows` lays them out by day, newest first.
 */

import type { EventSource } from "../provider-model";
import type { Severity, SeverityCounts } from "../severity";
import type { StatusCategory } from "../status";

/** One line of an event's side panel: a label and its value. */
export interface DashboardFact {
  label: string;
  value: string;
}

export interface DashboardEvent {
  /** Unique across apps and providers. */
  id: string;
  /** The app's repository path. */
  app: string;
  source: EventSource;
  /** When it happened (a commit) or ended (a run, a build, a scan), in milliseconds. */
  time: number;
  /** How it ended; null for a commit. */
  status: StatusCategory | null;
  /** A scan's highest severity; null for a clean scan. */
  severity?: Severity | null;
  /** A scan's findings per severity: the dashboard colors each count. */
  counts?: SeverityCounts;
  /** A scan that left projects out: its counts end in the warning `?`. */
  partial?: boolean;
  /** A warning (OpenShift's): not how something ended, but a problem all the same. */
  warning?: boolean;
  /**
   * When it stops being trusted (ms): a Snyk scan past Stale after. A stale one on a branch's tip stays on the Dashboard
   * older than its window, as what that branch has: a scan read before it doesn't say what is known today.
   */
  staleAt?: number;
  /** Still to start (a scan waiting in a queue), not running yet: its provider marks it apart from a running one. */
  waiting?: boolean;
  /** What happened, without the commit (shown beside it). */
  text: string;
  /** The branch it happened on: the provider's own (GitHub), else the one Git finds holding the commit. */
  branch?: string;
  sha: string;
  /** Its page (a run, a build), for `o`. */
  url?: string;
  /** Its entry in its provider's tab (a run's, a build's id): the details open and mark it. */
  entry?: string;
  /** The tab the details open on, when not its provider's first (an OpenShift warning: Events). */
  tab?: string;
  /** What the side panel shows beside the commit. */
  facts?: DashboardFact[];
}

/** A fact for the side panel, when it has a value. */
export const fact = (label: string, value: string | null | undefined): DashboardFact[] =>
  value ? [{ label, value }] : [];

/** How a run that ended in each status reads: `CI #812 failed`. */
export const VERBS: Record<StatusCategory, string> = {
  pass: "passed",
  fail: "failed",
  cancelled: "cancelled",
  skipped: "skipped",
  running: "running",
  unknown: "finished",
};

/** An ISO time in milliseconds; null when it isn't one. */
export const timeOf = (value: string | null | undefined) => {
  const time = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(time) ? time : null;
};

/** A commit on the app's main branch. */
export interface GitCommitEvent {
  hash: string;
  time: number;
  subject: string;
}

/** The commits on the app's main branch, `branch`. */
export function gitEvents(app: string, commits: readonly GitCommitEvent[], branch?: string): DashboardEvent[] {
  return commits.map(commit => ({
    id: `${app}:git:${commit.hash}`,
    app,
    source: "git",
    time: commit.time,
    status: null,
    text: commit.subject,
    sha: commit.hash,
    ...(branch ? { branch } : {}),
  }));
}

/** One event per run, however many commits' snapshots hold it. */
export function runEvents<T extends { id: string | number; updatedAt: string; headSha: string }>(
  app: string,
  source: EventSource,
  runs: readonly T[],
  describe: (run: T) => {
    status: StatusCategory;
    /** Still to start: see `DashboardEvent.waiting`. */
    waiting?: boolean;
    text: string;
    url?: string;
    branch?: string;
    facts: DashboardFact[];
  },
): DashboardEvent[] {
  const events = new Map<string, DashboardEvent>();
  for (const run of runs) {
    const time = timeOf(run.updatedAt);
    const id = `${app}:${source}:${run.id}`;
    if (time === null || events.has(id)) continue;
    events.set(id, { id, app, source, time, ...describe(run), sha: run.headSha, entry: String(run.id) });
  }
  return [...events.values()];
}

export type DashboardRow =
  /** The first row of a day: the date, so the times beside the events stay short. */
  { kind: "date"; time: number } | { kind: "event"; event: DashboardEvent };

export interface DashboardRowOptions {
  /** Each day's problems first, newest first, then the rest (the mode `problems first`). */
  problemsFirst?: boolean;
  /** Milliseconds to add to a UTC time to get local time, so days follow the local clock. */
  utcOffset?: (time: number) => number;
}

const DAY = 86_400_000;
const localOffset = (time: number) => -new Date(time).getTimezoneOffset() * 60_000;

/**
 * What needs someone: a failure, a warning, or something still running. A scan still waiting its turn in a queue
 * (hours in Sonar's) needs nobody yet: it is muted as the rest, and a problem once it runs.
 */
export const isDashboardProblem = (event: DashboardEvent): boolean =>
  event.status === "fail" || (event.status === "running" && !event.waiting) || event.warning === true;

/** A Dashboard filter's words (`/`): what it is typed as, split at spaces, in lower case. */
export const dashboardFilterWords = (filter: string): string[] => filter.toLowerCase().split(/\s+/).filter(Boolean);

/**
 * Whether an event matches a Dashboard filter: every word somewhere in its provider's name, its branch, what happened
 * or its commit, in any case (`github fail` lists GitHub's failures, `payments` a branch's events, `bf08` a commit's).
 */
export function matchesDashboardFilter(event: DashboardEvent, words: readonly string[], providerName: string): boolean {
  if (words.length === 0) return true;
  const text = `${providerName}\n${event.branch ?? ""}\n${event.text}\n${event.sha}`.toLowerCase();
  return words.every(word => text.includes(word));
}

/** The rows of the dashboard: each day's events newest first (its problems first, when asked), under its date. */
export function dashboardRows(events: readonly DashboardEvent[], options: DashboardRowOptions = {}): DashboardRow[] {
  const offset = options.utcOffset ?? localOffset;
  const dayOf = (time: number) => Math.floor((time + offset(time)) / DAY);
  const days: DashboardEvent[][] = [];
  let current: number | null = null;
  for (const event of [...events].sort((a, b) => b.time - a.time)) {
    const day = dayOf(event.time);
    if (day !== current) {
      days.push([]);
      current = day;
    }
    days.at(-1)?.push(event);
  }
  const rows: DashboardRow[] = [];
  for (const day of days) {
    const newest = day[0]?.time ?? 0;
    rows.push({ kind: "date", time: newest });
    // A stable sort: each part stays newest first.
    const ordered = options.problemsFirst
      ? [...day].sort((a, b) => Number(isDashboardProblem(b)) - Number(isDashboardProblem(a)))
      : day;
    for (const event of ordered) rows.push({ kind: "event", event });
  }
  return rows;
}

/** Each row's identity: an event by its id, a date by its time. */
const rowKey = (row: DashboardRow): string => (row.kind === "event" ? `event:${row.event.id}` : `date:${row.time}`);

/** Each row's content, once per row: a row kept stays kept, so it is serialized only when it is new. */
const contents = new WeakMap<DashboardRow, string>();
const contentOf = (row: DashboardRow): string => {
  let content = contents.get(row);
  if (content === undefined) {
    content = JSON.stringify(row);
    contents.set(row, content);
  }
  return content;
};

/**
 * The rows read again, with each row that did not change replaced by the one before it: a list keyed by row (Solid's
 * `For`) keeps those rows as they are and draws only the new and the changed ones. A date row is always new: its label
 * ("Today", "Yesterday") depends on the clock, not on the row.
 */
export function keepUnchangedRows(previous: readonly DashboardRow[], next: DashboardRow[]): DashboardRow[] {
  if (previous.length === 0) return next;
  const before = new Map<string, DashboardRow>();
  for (const row of previous) before.set(rowKey(row), row);
  return next.map(row => {
    if (row.kind === "date") return row;
    const kept = before.get(rowKey(row));
    return kept && contentOf(kept) === contentOf(row) ? kept : row;
  });
}
