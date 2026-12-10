import { formatDuration } from "../../../core/duration";
import type { JenkinsJob, JenkinsTestReport } from "../../../core/jenkins/types";
import type { JobLogEntry, JobLogSummaryLine } from "../shared/job-log-dialog";
import { stepsSummary, stepTime } from "../shared/log-summary";

const JENKINS_FULL_LOG = "full log";
const WHOLE_BUILD_ID = "build";

export const isWholeBuildEntry = (entry: { id: string | number }) => entry.id === WHOLE_BUILD_ID;

const count = (value: number) => value.toLocaleString("en-US");

function jenkinsTestCounts(report: JenkinsTestReport): string {
  return [
    report.failCount > 0 ? `${count(report.failCount)} failed` : "",
    report.passCount > 0 ? `${count(report.passCount)} passed` : "",
    report.skipCount > 0 ? `${count(report.skipCount)} skipped` : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function jenkinsLogEntries(pipeline: JenkinsJob): JobLogEntry[] {
  return [
    {
      id: WHOLE_BUILD_ID,
      name: JENKINS_FULL_LOG,
      detail: formatDuration(pipeline.startedAt, pipeline.completedAt) || undefined,
      navLabel: JENKINS_FULL_LOG,
    },
    ...pipeline.steps.map(stage => ({
      id: `stage:${stage.id}`,
      name: stage.name,
      detail: stepTime(stage) || undefined,
    })),
  ];
}

export function jenkinsBuildSummary(pipeline: JenkinsJob): JobLogSummaryLine[] {
  const lines = stepsSummary("STAGE", pipeline.steps);
  if (pipeline.tests)
    lines.push({
      text: ["Tests", jenkinsTestCounts(pipeline.tests)].filter(Boolean).join("  "),
      kind: "normal",
      mark: pipeline.tests.failCount > 0 ? "fail" : "pass",
    });
  return lines;
}
