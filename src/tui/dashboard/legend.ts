import type { DashboardEvent } from "../../core/dashboard/events";
import type { EventSource } from "../../core/provider-model";
import { moduleOf } from "../context/provider-modules";
import type { AnyProviderModule } from "../providers/module";
import { type EventMark, type LegendItem, runMark } from "../providers/shared/detail-legend";

/** The knot every event shows in, in its provider's color. */
export const KNOT = "█";

/**
 * An event's mark before its text, as its provider's tab shows it: how a run or build ended, or what its provider
 * marks instead (a scan: its worst finding's severity), with what it means. A commit has none.
 */
export function eventMark(event: DashboardEvent, modules: readonly AnyProviderModule[]): EventMark | null {
  const status = event.status;
  if (status === null) return null;
  const own = moduleOf(modules, event.source)?.eventMark;
  if (own) return own(event);
  return runMark(status, "cancelled");
}

/** The provider an event is from, by name: its knot's colour says it, the tooltip in words. */
export const eventSourceName = (event: DashboardEvent, modules: readonly AnyProviderModule[]): string =>
  moduleOf(modules, event.source)?.definition.displayName ?? (event.source === "git" ? "Git" : event.source);

/** The marks one provider's events use, for the side panel: the legend of the provider's own detail tab. */
export function markLegend(source: EventSource, modules: readonly AnyProviderModule[]): readonly LegendItem[] | null {
  return moduleOf(modules, source)?.legend ?? null;
}
