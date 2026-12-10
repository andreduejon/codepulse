import { severityColor } from "../../utils/severity";
import type { LegendItem } from "../shared/detail-legend";

export const SNYK_SEVERITY_LEGEND: LegendItem[] = (["critical", "high", "medium", "low"] as const).map(severity => [
  [["▲", theme => severityColor(theme, severity)]],
  severity,
]);
