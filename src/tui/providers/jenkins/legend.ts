/** Jenkins's marks, explained below its detail tab and beside its events on the Dashboard. */
import { type LegendItem, runLegend } from "../../components/detail-legend";
import { statusColor } from "../../utils/status-color";
import { statusIcon } from "../../utils/status-icon";

/** A cancelled build is `aborted` in Jenkins. `?` is a build that ended with no result Jenkins gave. */
export const JENKINS_LEGEND: LegendItem[] = [
  ...runLegend("aborted"),
  [[[statusIcon("unknown"), theme => statusColor(theme, "unknown")]], "unknown"],
];
