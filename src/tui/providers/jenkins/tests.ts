import type { JenkinsFailedTest, JenkinsTestReport, JenkinsTreeRow } from "../../../core/jenkins/types";
import type { ProviderTreeJob } from "../shared/provider-run-tree";

function shortClassName(className: string): string {
  return className.split(".").at(-1) || className;
}

export function testLabel(test: JenkinsFailedTest): string {
  return test.className ? `${shortClassName(test.className)} › ${test.name}` : test.name;
}

export function testFailureText(test: JenkinsFailedTest): string {
  const name = test.className ? `${test.className} › ${test.name}` : test.name;
  return [`${name}\n${test.details ?? "No error details."}`, test.stackTrace ?? ""].filter(Boolean).join("\n\n");
}

export function jenkinsTestsJob(report: JenkinsTestReport, buildUrl: string): ProviderTreeJob<JenkinsTreeRow> {
  return {
    id: "tests",
    name: "Tests",
    status: "completed",
    conclusion: report.failCount > 0 ? "failure" : "success",
    completedAt: null,
    steps: [],
    url: `${buildUrl.replace(/\/+$/, "")}/testReport/`,
    notes: report.failed.map((test, index) => ({ id: String(index), mark: "fail" as const, text: testLabel(test) })),
    raw: { kind: "tests", report },
  };
}
