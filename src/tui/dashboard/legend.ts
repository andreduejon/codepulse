import type { DashboardEvent } from "../../core/dashboard/events";
import type { EventSource } from "../../core/provider-model";
import { moduleOf } from "../context/provider-modules";
import type { AnyProviderModule } from "../providers/module";
import { type EventMark, type LegendItem, runMark } from "../providers/shared/detail-legend";

export function eventMark(event: DashboardEvent, modules: readonly AnyProviderModule[]): EventMark | null {
  const status = event.status;
  if (status === null) return null;
  const own = moduleOf(modules, event.source)?.eventMark;
  if (own) return own(event);
  return runMark(status, "cancelled");
}

export const eventSourceName = (event: DashboardEvent, modules: readonly AnyProviderModule[]): string =>
  moduleOf(modules, event.source)?.definition.displayName ?? (event.source === "git" ? "Git" : event.source);

export function markLegend(source: EventSource, modules: readonly AnyProviderModule[]): readonly LegendItem[] | null {
  return moduleOf(modules, source)?.legend ?? null;
}
