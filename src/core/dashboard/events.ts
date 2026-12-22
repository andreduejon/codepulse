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
  /**
   * A scan (`staleAt`) of a branch's tip, when it was read: once stale it stays older than the window, also on a
   * Dashboard kept open as the minutes pass.
   */
  onBranchTip?: boolean;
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
  /**
   * What it is a run of, so a later one on its branch is the same thing again: a GitHub workflow, a Jenkins job, an
   * OpenShift BuildConfig in its namespace, a Sonar project, Snyk's scans. None for what no later run settles (a
   * warning about a pod, a pull request).
   */
  subject?: string;
  /**
   * How many first-parent steps its commit is behind its branch's tip, where Git found its branch (a scan's). What came
   * first on the branch, for a later run to fix: a scan of an older commit made later fixes nothing on the tip.
   */
  depth?: number;
  /** How it is named as the run that fixed one before it (`#813`); its commit's short hash without. */
  label?: string;
  /**
   * A failure (or a scan's findings) that a later run of the same thing on its branch passed: what passed (`#813`). It
   * is no problem any more: muted, and out of `problems only`.
   */
  fixedBy?: string;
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
  queued: "queued",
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
  describe: (run: T) => Pick<DashboardEvent, "text" | "url" | "branch" | "subject" | "label"> & {
    status: StatusCategory;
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
  | { kind: "date"; time: number }
  | { kind: "event"; event: DashboardEvent }
  /** The line under what came in since the Dashboard was last left (`time`): the events above it are newer. */
  | { kind: "seen"; time: number };

/**
 * When the Dashboard was last left (`left`, the line's label) and the newest event it showed then (`newest`, on its
 * server's clock, or `left` when it showed none). An event is new when it is newer than `newest` (and not from a clock
 * far ahead): one that happened just before leaving but was read after it, or a server's clock behind this one, still
 * counts.
 */
export interface DashboardSeen {
  newest: number;
  left: number;
}

/** How far ahead of this clock a server's may be. */
const CLOCK_AHEAD_MS = 5 * 60_000;

/**
 * A time to save as the newest seen at `now`: `now` for one further ahead, a wrong clock's (a commit made on another
 * machine), which would otherwise keep every later event from being new.
 */
export const seenTime = (time: number, now: number): number => (time > now + CLOCK_AHEAD_MS ? now : time);

/**
 * Whether an event is new since `seen` at `now`: newer than the newest seen, and not from a clock far ahead (which
 * would be new on every visit until its time comes).
 */
const isNewSince = (event: DashboardEvent, seen: DashboardSeen, now: number): boolean =>
  event.time > seen.newest && event.time <= now + CLOCK_AHEAD_MS;

/**
 * What the Dashboard saves as it is left at `left`, having shown `events` (what its filter, mode and provider badges
 * left): the newest of them, never older than the newest saved before. A time from a clock far ahead counts only
 * when there is no other (as `left`): it would move the line past what was really seen. Null without either: nothing
 * was seen.
 */
export function seenOnLeaving(
  events: readonly DashboardEvent[],
  left: number,
  previous?: DashboardSeen | null,
): DashboardSeen | null {
  const times = events.map(event => event.time);
  if (previous) times.push(previous.newest);
  if (times.length === 0) return null;
  const newest = times.reduce((max, time) => (seenTime(time, left) === time ? Math.max(max, time) : max), -Infinity);
  return { newest: Number.isFinite(newest) ? newest : left, left };
}

export interface DashboardRowOptions {
  /** Each day's problems first, newest first, then the rest (the mode `problems first`). */
  problemsFirst?: boolean;
  /** Milliseconds to add to a UTC time to get local time, so days follow the local clock. */
  utcOffset?: (time: number) => number;
  /**
   * When the Dashboard was last left: a line goes under the events new since, when there are any. Not with
   * `problemsFirst`, which isn't in time order.
   */
  seen?: DashboardSeen | null;
  /** The time now, with `seen`: an event from a clock far ahead isn't new. */
  now?: number;
}

const DAY = 86_400_000;
const localOffset = (time: number) => -new Date(time).getTimezoneOffset() * 60_000;

/**
 * What needs someone: a failure or a warning no later run fixed, or something still running. A run or scan still
 * queued (hours in Sonar's queue) needs nobody yet: it is muted as the rest, and a problem once it runs.
 */
export const isDashboardProblem = (event: DashboardEvent): boolean =>
  event.status === "running" || ((event.status === "fail" || event.warning === true) && event.fixedBy === undefined);

/**
 * Whether a run settles the failures of the same thing before it on its branch: it passed, whole (a partial scan left
 * projects out) and still trusted (a scan past Stale after is not). Cancelled, queued, running and partial runs never do.
 */
const settles = (event: DashboardEvent, now: number): boolean =>
  event.status === "pass" && event.partial !== true && (event.staleAt === undefined || event.staleAt > now);

const opens = (event: DashboardEvent): boolean => event.status === "fail" || event.warning === true;

/**
 * The order a group's runs came in: by their commits' place on their branch (an older commit run again later is still
 * before the tip), then by time (a commit run again). Only when Git placed every one of them: one it didn't (a run
 * newer than the read, a commit past the branch's recent line) puts the whole group in time order, so the order holds.
 * A pass and a failure at the same time: the pass first, so only a strictly later pass fixes a failure.
 */
const byTime = (a: DashboardEvent, b: DashboardEvent): number => a.time - b.time || Number(opens(a)) - Number(opens(b));
const byDepth = (a: DashboardEvent, b: DashboardEvent): number => (b.depth ?? 0) - (a.depth ?? 0) || byTime(a, b);
const runOrder = (group: readonly DashboardEvent[]) =>
  group.every(event => event.depth !== undefined) ? byDepth : byTime;

/**
 * The events, each failure (or scan with findings) that a later run of the same thing on the same branch settled
 * marked with what settled it (`fixedBy`): the first such run after it. Only events with a subject and a branch take
 * part, so nothing is settled by a run of something else, or on another branch.
 */
export function markFixed(events: readonly DashboardEvent[], now: number): readonly DashboardEvent[] {
  const groups = new Map<string, DashboardEvent[]>();
  for (const event of events) {
    // A run that neither fails nor settles (cancelled, queued, running) has no say, also in the group's order.
    if (!event.subject || !event.branch || !(opens(event) || settles(event, now))) continue;
    const key = `${event.app}\n${event.source}\n${event.subject}\n${event.branch}`;
    const group = groups.get(key);
    if (group) group.push(event);
    else groups.set(key, [event]);
  }
  const fixed = new Map<string, string>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    let open: DashboardEvent[] = [];
    for (const event of [...group].sort(runOrder(group))) {
      if (opens(event)) open.push(event);
      else if (settles(event, now) && open.length > 0) {
        const by = event.label ?? event.sha.slice(0, 7);
        // In time order, an older commit's pass can come after a newer one's failure: it settles nothing there.
        const newer = (failure: DashboardEvent) =>
          event.depth !== undefined && failure.depth !== undefined && failure.depth < event.depth;
        for (const failure of open) if (!newer(failure)) fixed.set(failure.id, by);
        open = open.filter(newer);
      }
    }
  }
  if (fixed.size === 0) return events;
  return events.map(event => {
    const by = fixed.get(event.id);
    return by === undefined ? event : { ...event, fixedBy: by };
  });
}

/**
 * The events read the Dashboard shows: those of the providers `on` (all without it) in the window from `since` to `now`,
 * `read` itself when it keeps them all. A stale scan of a branch's tip stays older than the window, as it is what that
 * branch has. Any other scan leaves as it grows older than the window, as a run does.
 */
export function eventsInWindow(
  read: DashboardEvent[],
  since: number,
  now: number,
  on?: ReadonlySet<EventSource>,
): DashboardEvent[] {
  const keep = (event: DashboardEvent) =>
    (!on || on.has(event.source)) &&
    (event.time >= since || (event.onBranchTip === true && event.staleAt !== undefined && event.staleAt <= now));
  return read.every(keep) ? read : read.filter(keep);
}

/**
 * The events read and those the providers hold now, one per id, newest first: `read` itself when the held ones change
 * nothing. A held event older than `since` is left out. The newer copy of an id wins: a run going again under its id (a
 * GitHub re-run) over its cached end, a cached end over a provider's older copy. At the same time the provider's own,
 * when it changed (a warning keeps its first time: its count, or the commit of its newest copy). A held event without a
 * branch takes the one its id had on the same commit, else any read event's on its commit, and its commit's place on
 * that branch as the read found it, so a run going again keeps the order it came in.
 */
export function mergeEvents(read: DashboardEvent[], held: readonly DashboardEvent[], since: number): DashboardEvent[] {
  if (held.length === 0) return read;
  const byId = new Map(read.map(event => [event.id, event] as const));
  const branches = new Map(read.flatMap(event => (event.branch ? [[event.sha, event.branch] as const] : [])));
  const depths = new Map(
    read.flatMap(event =>
      event.branch && event.depth !== undefined ? [[`${event.branch}\n${event.sha}`, event.depth] as const] : [],
    ),
  );
  let changed = false;
  for (const event of held) {
    if (event.time < since) continue;
    const known = byId.get(event.id);
    const same = known?.time === event.time && known.text === event.text && known.sha === event.sha;
    if (known && (known.time > event.time || same)) continue;
    // The branch it had only on the same commit: one that moved takes its new commit's.
    const branch = event.branch ?? (known?.sha === event.sha ? known.branch : undefined) ?? branches.get(event.sha);
    const depth = branch ? depths.get(`${branch}\n${event.sha}`) : undefined;
    byId.set(event.id, { ...event, ...(branch ? { branch } : {}), ...(depth === undefined ? {} : { depth }) });
    changed = true;
  }
  return changed ? [...byId.values()].sort((a, b) => b.time - a.time) : read;
}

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
  const seen = options.seen;
  if (seen == null || options.problemsFirst) return rows;
  const now = options.now ?? Number.POSITIVE_INFINITY;
  const lastNew = rows.findLastIndex(row => row.kind === "event" && isNewSince(row.event, seen, now));
  if (lastNew < 0) return rows;
  // One from a clock far ahead sorts above the new ones: the line goes under the last new one.
  const older = rows.findIndex((row, index) => index > lastNew && row.kind === "event");
  // Above the day an older event starts, when it starts one; at the end when every event is newer.
  const at = older < 0 ? rows.length : rows[older - 1]?.kind === "date" ? older - 1 : older;
  rows.splice(at, 0, { kind: "seen", time: seen.left });
  return rows;
}

/** The events new at `now` since the Dashboard was last left, and how many of them failed. */
export function eventsSince(
  events: readonly DashboardEvent[],
  seen: DashboardSeen | null | undefined,
  now: number,
): { count: number; failed: number } {
  const counted = { count: 0, failed: 0 };
  if (seen == null) return counted;
  for (const event of events)
    if (isNewSince(event, seen, now)) {
      counted.count++;
      if (event.status === "fail") counted.failed++;
    }
  return counted;
}

/** Each row's identity: an event by its id, a date or the line by its time. */
const rowKey = (row: DashboardRow): string =>
  row.kind === "event" ? `event:${row.event.id}` : `${row.kind}:${row.time}`;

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
