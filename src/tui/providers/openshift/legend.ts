import type { StatusCategory } from "../../../core/status";
import type { Theme } from "../../context/theme";
import { statusIcon } from "../../utils/status-icon";
import type { LegendItem } from "../shared/detail-legend";
import { statusColor } from "../shared/status";
import type { EventsRow } from "./events-tree";

const LABELS = { pass: "passed", running: "running", fail: "failed", cancelled: "cancelled" } as const;

export const openShiftStatusWord = (category: StatusCategory): string =>
  category in LABELS ? LABELS[category as keyof typeof LABELS] : "unknown";
export const OPENSHIFT_WARNING_WORDS = "warning: its events are in the Events tab";

export const OPENSHIFT_LEGEND: LegendItem[] = (["pass", "running", "fail", "cancelled"] as const).map(category => [
  [[statusIcon(category), theme => statusColor(theme, category)]],
  LABELS[category],
]);

export const OPENSHIFT_WARNING_LEGEND: LegendItem = [[["!", theme => theme.warning]], "warning"];

const EVENTS_COLORS: readonly [level: "failure" | "warning" | "normal", color: (theme: Theme) => string][] = [
  ["failure", theme => statusColor(theme, "fail")],
  ["warning", theme => theme.warning],
  ["normal", theme => statusColor(theme, "pass")],
];

export function eventsLegend(rows: readonly EventsRow[]): LegendItem[] | null {
  const reasons = rows.filter(row => row.kind === "reason");
  const items: LegendItem[] = EVENTS_COLORS.filter(([level]) =>
    reasons.some(row => !row.cached && row.level === level),
  ).map(([level, color]) => [[["■", color]], level]);
  if (reasons.some(row => row.cached)) items.push([[["■", theme => theme.foregroundMuted]], "only in the cache"]);
  return items.length > 0 ? items : null;
}
