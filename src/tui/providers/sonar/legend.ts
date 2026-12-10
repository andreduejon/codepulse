import { SONAR_SEVERITIES, type SonarRating } from "../../../core/sonar/types";
import { statusIcon } from "../../utils/status-icon";
import type { LegendItem } from "../shared/detail-legend";
import { statusColor } from "../shared/status";
import { ratingColor, sonarSeverityColor } from "./colors";

const mark = (category: "pass" | "fail" | "running" | "queued", word: string): LegendItem => [
  [[statusIcon(category), theme => statusColor(theme, category)]],
  word,
];

export const SONAR_GATE_LEGEND: LegendItem[] = [
  mark("pass", "passed"),
  mark("running", "running"),
  mark("queued", "queued"),
  mark("fail", "failed"),
  [
    (["A", "B", "C", "D", "E"] as SonarRating[]).map(rating => [rating, theme => ratingColor(theme, rating)]),
    "rating, best to worst",
  ],
];

export const SONAR_ISSUES_LEGEND: LegendItem[] = SONAR_SEVERITIES.map(severity => [
  [["▲", theme => sonarSeverityColor(theme, severity)]],
  severity,
]);

export const SONAR_EVENTS_LEGEND: LegendItem[] = [
  mark("pass", "gate passed"),
  mark("running", "running"),
  mark("queued", "queued"),
  mark("fail", "gate failed"),
];
