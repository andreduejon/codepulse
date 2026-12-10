import type { EventSource } from "../provider-model";
import type { Severity, SeverityCounts } from "../severity";
import type { StatusCategory } from "../status";

export interface DashboardFact {
  label: string;
  value: string;
}

export interface DashboardEvent {
  id: string;
  app: string;
  source: EventSource;
  time: number;
  status: StatusCategory | null;
  severity?: Severity | null;
  counts?: SeverityCounts;
  partial?: boolean;
  warning?: boolean;
  staleAt?: number;
  text: string;
  branch?: string;
  sha: string;
  url?: string;
  entry?: string;
  tab?: string;
  facts?: DashboardFact[];
  subject?: string;
  label?: string;
  fixedBy?: string;
}

export const fact = (label: string, value: string | null | undefined): DashboardFact[] =>
  value ? [{ label, value }] : [];

export const VERBS: Record<StatusCategory, string> = {
  pass: "passed",
  fail: "failed",
  cancelled: "cancelled",
  skipped: "skipped",
  running: "running",
  queued: "queued",
  unknown: "finished",
};

export const timeOf = (value: string | null | undefined) => {
  const time = value ? Date.parse(value) : Number.NaN;
  return Number.isFinite(time) ? time : null;
};

export interface GitCommitEvent {
  hash: string;
  time: number;
  subject: string;
}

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

export type DashboardRow = { kind: "date"; time: number } | { kind: "event"; event: DashboardEvent };

export interface DashboardRowOptions {
  problemsFirst?: boolean;
  utcOffset?: (time: number) => number;
}

const DAY = 86_400_000;
const localOffset = (time: number) => -new Date(time).getTimezoneOffset() * 60_000;

export const isDashboardProblem = (event: DashboardEvent): boolean =>
  event.status === "running" || ((event.status === "fail" || event.warning === true) && event.fixedBy === undefined);

/**
 * Whether a run settles the failures of the same thing before it on its branch: it passed, whole (a partial scan left
 * projects out) and still trusted (a scan past Stale after is not). Cancelled, queued, running and partial runs never do.
 */
const settles = (event: DashboardEvent, now: number): boolean =>
  event.status === "pass" && event.partial !== true && (event.staleAt === undefined || event.staleAt > now);

export function markFixed(events: readonly DashboardEvent[], now: number): readonly DashboardEvent[] {
  const groups = new Map<string, DashboardEvent[]>();
  for (const event of events) {
    if (!event.subject || !event.branch || event.status === null) continue;
    const key = `${event.app}\n${event.source}\n${event.subject}\n${event.branch}`;
    const group = groups.get(key);
    if (group) group.push(event);
    else groups.set(key, [event]);
  }
  const fixed = new Map<string, string>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    let open: DashboardEvent[] = [];
    for (const event of [...group].sort((a, b) => a.time - b.time)) {
      if (event.status === "fail" || event.warning === true) open.push(event);
      else if (settles(event, now) && open.length > 0) {
        const by = event.label ?? event.sha.slice(0, 7);
        for (const failure of open) fixed.set(failure.id, by);
        open = [];
      }
    }
  }
  if (fixed.size === 0) return events;
  return events.map(event => {
    const by = fixed.get(event.id);
    return by === undefined ? event : { ...event, fixedBy: by };
  });
}

export const dashboardFilterWords = (filter: string): string[] => filter.toLowerCase().split(/\s+/).filter(Boolean);

export function matchesDashboardFilter(event: DashboardEvent, words: readonly string[], providerName: string): boolean {
  if (words.length === 0) return true;
  const text = `${providerName}\n${event.branch ?? ""}\n${event.text}\n${event.sha}`.toLowerCase();
  return words.every(word => text.includes(word));
}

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

const rowKey = (row: DashboardRow): string => (row.kind === "event" ? `event:${row.event.id}` : `date:${row.time}`);

const contents = new WeakMap<DashboardRow, string>();
const contentOf = (row: DashboardRow): string => {
  let content = contents.get(row);
  if (content === undefined) {
    content = JSON.stringify(row);
    contents.set(row, content);
  }
  return content;
};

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
