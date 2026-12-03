/** Sonar's marks, explained below its detail tabs and beside its events on the Dashboard. */
import { SONAR_SEVERITIES, type SonarRating } from "../../../core/sonar/types";
import type { LegendItem } from "../shared/detail-legend";
import { statusColor } from "../shared/status";
import { ratingColor, sonarSeverityColor } from "./colors";

/** The gate's marks, then the ratings' letters in their colors. */
export const SONAR_GATE_LEGEND: LegendItem[] = [
  [[["✓", theme => theme.success]], "passed"],
  [[["✗", theme => theme.error]], "failed"],
  [
    (["A", "B", "C", "D", "E"] as SonarRating[]).map(rating => [rating, theme => ratingColor(theme, rating)]),
    "rating, best to worst",
  ],
  // What moved since the branch's analysis before, signed as a diff's counts: green when better, red when worse.
  [
    [
      ["+", theme => theme.success],
      ["-", theme => theme.success],
    ],
    "better",
  ],
  [
    [
      ["+", theme => theme.error],
      ["-", theme => theme.error],
    ],
    "worse since the analysis before",
  ],
];

/** A scan still waiting in Sonar's queue. */
export const SONAR_QUEUED_LEGEND: LegendItem[] = [[[["●", theme => statusColor(theme, "running")]], "queued in Sonar"]];

/** An issue's triangle in its severity's color, worst first: a blocker in Snyk's critical. */
export const SONAR_ISSUES_LEGEND: LegendItem[] = SONAR_SEVERITIES.map(severity => [
  [["▲", theme => sonarSeverityColor(theme, severity)]],
  severity,
]);

/** Its events on the Dashboard: how the gate ended, or a scan still waiting in Sonar's queue. */
export const SONAR_EVENTS_LEGEND: LegendItem[] = [
  [[["✓", theme => theme.success]], "gate passed"],
  [[["✗", theme => theme.error]], "gate failed"],
  [[["●", theme => statusColor(theme, "running")]], "queued in Sonar"],
];
