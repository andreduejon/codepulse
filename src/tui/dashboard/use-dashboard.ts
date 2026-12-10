import { type Accessor, createEffect, createMemo, createSignal, onCleanup, untrack } from "solid-js";
import {
  type DashboardEvent,
  type DashboardRow,
  dashboardFilterWords,
  dashboardRows,
  isDashboardProblem,
  keepUnchangedRows,
  markFixed,
  matchesDashboardFilter,
} from "../../core/dashboard/events";
import type { ReadOptions } from "../../core/dashboard/load";
import {
  type DashboardMode,
  type DashboardSettings,
  DEFAULT_DASHBOARD_SETTINGS,
  nextDashboardMode,
} from "../../core/dashboard-settings";
import type { EventSource } from "../../core/provider-model";
import { RECENT_APPS } from "../constants";
import { clockNow } from "../utils/clock";
import { rememberRecent } from "../utils/recent";

export interface DashboardApp {
  path: string;
  name: string;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const RELOAD_DELAY_MS = 300;

export function dashboardRowKey(row: DashboardRow | undefined): string | null {
  return row?.kind === "event" ? `event:${row.event.id}` : null;
}

export interface DashboardState {
  app: Accessor<DashboardApp>;
  settings: Accessor<DashboardSettings>;
  rows: Accessor<DashboardRow[]>;
  mode: Accessor<DashboardMode>;
  setMode: (mode: DashboardMode) => void;
  nextMode: () => void;
  filter: Accessor<string>;
  setFilter: (filter: string) => void;
  eventCount: Accessor<number>;
  totalCount: Accessor<number>;
  allEvents: Accessor<readonly DashboardEvent[]>;
  hidden: Accessor<ReadonlySet<EventSource>>;
  toggleSource: (source: EventSource) => void;
  cursor: Accessor<number>;
  selected: Accessor<DashboardEvent | null>;
  select: (index: number) => void;
  move: (delta: number) => void;
  moveToEnd: (end: "first" | "last") => void;
  activate: () => DashboardEvent | null;
  loading: Accessor<boolean>;
  reload: () => Promise<void>;
}

/**
 * The open app's dashboard: its data and cursor. It reads the app's events when the dashboard is shown, again when
 * the app or the settings change, when its providers write to their caches or its graph is read again, and on
 * `reload`. It never reads while hidden. Nothing is fetched: the app's provider views fill the caches.
 */
export function useDashboard(
  opts: Readonly<{
    app: Accessor<DashboardApp>;
    active: Accessor<boolean>;
    reloadDelayMs?: number;
    settings?: Accessor<DashboardSettings>;
    onSettingsChange?: (next: DashboardSettings) => void;
    changes?: Accessor<unknown>;
    now?: () => number;
    /** How the app's events are read (tests); from Git and the provider caches otherwise. */
    load: (app: string, options: ReadOptions) => Promise<DashboardEvent[]>;
    onCacheWrite?: (listener: (repoPath: string) => void) => () => void;
    live?: Accessor<DashboardEvent[]>;
    shownSources?: Accessor<ReadonlySet<EventSource>>;
    sourceName?: (source: EventSource) => string;
  }>,
): DashboardState {
  const settings = () => opts.settings?.() ?? DEFAULT_DASHBOARD_SETTINGS;
  const windowDays = createMemo(() => settings().windowDays);
  const [loaded, setLoaded] = createSignal<ReadonlyMap<string, DashboardEvent[]>>(new Map());
  const events = () => loaded().get(opts.app().path) ?? [];
  const [loading, setLoading] = createSignal(false);
  const [selectedKey, setSelectedKey] = createSignal<string | null>(null);
  const [hidden, setHidden] = createSignal<ReadonlySet<EventSource>>(new Set());
  const [filter, setFilter] = createSignal("");
  let controller: AbortController | undefined;
  let reloadTimer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => {
    controller?.abort();
    if (reloadTimer) clearTimeout(reloadTimer);
  });

  const reload = async () => {
    controller?.abort();
    const current = new AbortController();
    controller = current;
    const app = untrack(opts.app);
    const now = (opts.now ?? Date.now)();
    const since = now - untrack(windowDays) * DAY;
    setLoading(true);
    try {
      const loaded = await opts.load(app.path, {
        since,
        now,
        signal: current.signal,
      });
      if (current.signal.aborted) return;
      // The last few apps read keep their events, so coming back shows them at once; older ones read again.
      setLoaded(current => rememberRecent(current, app.path, loaded, RECENT_APPS));
    } finally {
      if (controller === current) setLoading(false);
    }
  };
  const reloadSoon = () => {
    if (reloadTimer) clearTimeout(reloadTimer);
    reloadTimer = setTimeout(() => {
      reloadTimer = undefined;
      if (untrack(opts.active)) void reload();
    }, opts.reloadDelayMs ?? RELOAD_DELAY_MS);
  };

  createEffect(() => {
    if (!opts.active()) return;
    opts.app();
    windowDays();
    void untrack(reload);
  });
  // A new app starts with the cursor on its newest event.
  createEffect(() => {
    opts.app();
    setSelectedKey(null);
  });
  createEffect(() => {
    if (!opts.active()) return;
    let first = true;
    createEffect(() => {
      opts.changes?.();
      if (first) first = false;
      else reloadSoon();
    });
    const stop = opts.onCacheWrite?.(reloadSoon);
    if (stop) onCleanup(stop);
  });

  const since = () => (opts.now ?? clockNow)() - windowDays() * DAY;
  const readOn = createMemo<DashboardEvent[]>(previous => {
    if (!opts.active()) return previous;
    const read = events();
    const on = opts.shownSources?.();
    const start = since();
    // A stale scan the read kept older than the window (a branch tip's) stays: what that branch has.
    const keep = (event: DashboardEvent) =>
      (!on || on.has(event.source)) && (event.time >= start || event.staleAt !== undefined);
    return read.every(keep) ? read : read.filter(keep);
  }, []);
  const merged = createMemo<DashboardEvent[]>(previous => {
    if (!opts.active()) return previous;
    const read = readOn();
    const on = opts.shownSources?.();
    const held = (opts.live?.() ?? []).filter(event => !on || on.has(event.source));
    if (held.length === 0) return read;
    const start = since();
    const byId = new Map(read.map(event => [event.id, event] as const));
    const branches = new Map(read.flatMap(event => (event.branch ? [[event.sha, event.branch] as const] : [])));
    let changed = false;
    for (const event of held) {
      if (event.time < start) continue;
      // The newer wins: a run going again under its id (a GitHub re-run) over its cached end, a cached end over a
      // provider's older copy. At the same time the provider's own, when it changed (a warning keeps its first time:
      // its count, or the commit of its newest copy).
      const known = byId.get(event.id);
      const same = known?.time === event.time && known.text === event.text && known.sha === event.sha;
      if (known && (known.time > event.time || same)) continue;
      // The branch it had only on the same commit: one that moved takes its new commit's.
      const branch = event.branch ?? (known?.sha === event.sha ? known.branch : undefined) ?? branches.get(event.sha);
      byId.set(event.id, branch ? { ...event, branch } : event);
      changed = true;
    }
    return changed ? [...byId.values()].sort((a, b) => b.time - a.time) : read;
  }, []);
  const all = createMemo<readonly DashboardEvent[]>(previous => {
    if (!opts.active()) return previous;
    return markFixed(merged(), (opts.now ?? clockNow)());
  }, []);
  const mode = () => settings().mode;
  const shown = createMemo<readonly DashboardEvent[]>(previous => {
    if (!opts.active()) return previous;
    const left = hidden();
    const problemsOnly = mode() === "problems only";
    const words = dashboardFilterWords(filter());
    if (left.size === 0 && !problemsOnly && words.length === 0) return all();
    const name = opts.sourceName ?? ((source: EventSource) => source);
    return all().filter(
      event =>
        !left.has(event.source) &&
        (!problemsOnly || isDashboardProblem(event)) &&
        matchesDashboardFilter(event, words, name(event.source)),
    );
  }, []);
  // A row read again unchanged stays the same row, so the view keeps it mounted.
  const rows = createMemo<DashboardRow[]>(previous => {
    if (!opts.active()) return previous;
    return keepUnchangedRows(previous, dashboardRows(shown(), { problemsFirst: mode() === "problems first" }));
  }, []);
  const setMode = (next: DashboardMode) => {
    if (next !== mode()) opts.onSettingsChange?.({ ...settings(), mode: next });
  };
  const toggleSource = (source: EventSource) =>
    setHidden(current => {
      const next = new Set(current);
      if (!next.delete(source)) next.add(source);
      return next;
    });
  const selectable = createMemo(() => rows().flatMap((row, index) => (dashboardRowKey(row) === null ? [] : [index])));
  const cursor = createMemo(() => {
    const key = selectedKey();
    const index = key === null ? -1 : rows().findIndex(row => dashboardRowKey(row) === key);
    return index >= 0 ? index : (selectable()[0] ?? -1);
  });

  const select = (index: number) => {
    const key = dashboardRowKey(rows()[index]);
    if (key !== null) setSelectedKey(key);
  };
  const move = (delta: number) => {
    const stops = selectable();
    if (stops.length === 0) return;
    const at = stops.indexOf(cursor());
    select(stops[Math.max(0, Math.min(stops.length - 1, at + delta))] ?? -1);
  };
  const moveToEnd = (end: "first" | "last") => {
    const stops = selectable();
    select((end === "first" ? stops[0] : stops.at(-1)) ?? -1);
  };
  const selected = () => {
    const row = rows()[cursor()];
    return row?.kind === "event" ? row.event : null;
  };

  return {
    app: opts.app,
    settings,
    rows,
    mode,
    setMode,
    nextMode: () => setMode(nextDashboardMode(mode())),
    filter,
    setFilter: (next: string) => setFilter(next.trim()),
    eventCount: () => shown().length,
    totalCount: () => all().length,
    allEvents: all,
    hidden,
    toggleSource,
    cursor,
    selected,
    select,
    move,
    moveToEnd,
    activate: selected,
    // Only the first read of an app shows as reading: a re-read (a provider wrote, r, the graph changed, back from
    // another app) keeps the events on screen, so it needs no label and doesn't make the footer blink.
    loading: () => loading() && !loaded().has(opts.app().path),
    reload,
  };
}
