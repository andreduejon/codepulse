/** Sonar's marks, explained below its detail tabs and beside its events on the Dashboard. */
import { SONAR_SEVERITIES, type SonarRating } from "../../../core/sonar/types";
import type { LegendItem } from "../../components/detail-legend";
import { statusColor } from "../../utils/status-color";
import { statusIcon } from "../../utils/status-icon";
import { ratingColor, sonarSeverityColor } from "./colors";

const mark = (category: "pass" | "fail" | "running" | "queued", word: string): LegendItem => [
  [[statusIcon(category), theme => statusColor(theme, category)]],
  word,
];

/**
 * The Quality tab's marks, every one whatever the commit shows, in the CI tabs' order: how a gate ended, a scan Sonar
 * analyses (running) or that waits in its queue (queued), an analysis without a gate; then the ratings' letters in
 * their colors (best first, as everyone reads them).
 */
export const SONAR_GATE_LEGEND: LegendItem[] = [
  mark("pass", "passed"),
  mark("running", "running"),
  mark("queued", "queued"),
  mark("fail", "failed"),
  [[["·", theme => theme.foregroundMuted]], "no quality gate"],
  [(["A", "B", "C", "D", "E"] as SonarRating[]).map(rating => [rating, theme => ratingColor(theme, rating)]), "rating"],
];

/** An issue's triangle in its severity's color, worst first: a blocker in Snyk's critical. */
export const SONAR_ISSUES_LEGEND: LegendItem[] = SONAR_SEVERITIES.map(severity => [
  [["▲", theme => sonarSeverityColor(theme, severity)]],
  severity,
]);

/** Its events on the Dashboard: how the gate ended, or a scan still to come, queued or running in Sonar. */
export const SONAR_EVENTS_LEGEND: LegendItem[] = [
  mark("pass", "gate passed"),
  mark("running", "running"),
  mark("queued", "queued"),
  mark("fail", "gate failed"),
];
