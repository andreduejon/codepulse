/** OpenShift's marks, explained below its detail tab and beside its events on the Dashboard. */
import type { StatusCategory } from "../../../core/status";
import type { LegendItem } from "../../components/detail-legend";
import type { Theme } from "../../context/theme";
import { statusColor } from "../../utils/status-color";
import { statusIcon } from "../../utils/status-icon";
import type { EventsRow } from "./events-tree";

/** The row marks, explained below the tree (the namespace badges in the graph carry none), in the CI tabs' words. */
const LABELS = { pass: "passed", running: "running", fail: "failed", cancelled: "cancelled" } as const;

/** A resource's status in words, as the legend and its mark's tooltip say it. */
export const openShiftStatusWord = (category: StatusCategory): string =>
  category in LABELS ? LABELS[category as keyof typeof LABELS] : "unknown";
/** The `!` under the mouse: what it means, and where its events are. */
export const OPENSHIFT_WARNING_WORDS = "warning: its events are in the Events tab";

export const OPENSHIFT_LEGEND: LegendItem[] = (["pass", "running", "fail", "cancelled"] as const).map(category => [
  [[statusIcon(category), theme => statusColor(theme, category)]],
  LABELS[category],
]);

/** `?`: a status codepulse doesn't know, as OpenShift wrote it (the tooltip says `unknown`). */
export const OPENSHIFT_UNKNOWN_LEGEND: LegendItem = [
  [[statusIcon("unknown"), theme => statusColor(theme, "unknown")]],
  openShiftStatusWord("unknown"),
];

/** `!`: OpenShift warned about the resource. Its warnings are in the Events tab. */
export const OPENSHIFT_WARNING_LEGEND: LegendItem = [[["!", theme => theme.warning]], "warning"];

/** The Events tab's reasons are colored text: a block in each color, as the graph's Events counts are colored. */
const EVENTS_COLORS: readonly [level: "failure" | "warning" | "normal", color: (theme: Theme) => string][] = [
  ["failure", theme => statusColor(theme, "fail")],
  ["warning", theme => theme.warning],
  ["normal", theme => statusColor(theme, "pass")],
];

/** The Events tab's colours, all of them whenever it has an event, as the other tabs list every mark. Muted: every
 * event of it is only in the cache. */
export const EVENTS_LEGEND: LegendItem[] = [
  ...EVENTS_COLORS.map(([level, color]): LegendItem => [[["■", color]], level]),
  [[["■", theme => theme.foregroundMuted]], "only in the cache"],
];

/** The Events tab's legend: every colour while a reason shows. */
export const eventsLegend = (rows: readonly EventsRow[]): LegendItem[] | null =>
  rows.some(row => row.kind === "reason") ? EVENTS_LEGEND : null;
