/**
 * A Jenkins build as JSON to copy (`Copy build as JSON`): the build, its stages, its test report with the failed
 * tests, and the end of its failed stage's log (of the whole console when the stage has no part of its own).
 */

import type { JenkinsJob, JenkinsRun } from "../../../core/jenkins/types";
import { categorize } from "../../../core/status";
import { LOG_UNREADABLE, logExcerpt } from "../shared/log-excerpt";
import { sliceStageLog } from "./stage-log";

/** The build's console, read for the copy. */
export type ReadConsole = (run: JenkinsRun, signal?: AbortSignal) => Promise<string>;

export async function jenkinsBuildJson(
  run: JenkinsRun,
  pipeline: JenkinsJob | null,
  readConsole: ReadConsole,
  signal?: AbortSignal,
): Promise<string> {
  const failedStage = pipeline?.steps.find(stage => categorize(stage.status, stage.conclusion) === "fail");
  const failed = categorize(run.status, run.conclusion) === "fail";
  let log: { stage: string | null; lines: string[] } | { stage: string | null; error: string } | null = null;
  if (failed) {
    const stage = failedStage?.name ?? null;
    try {
      const output = await readConsole(run, signal);
      const part = stage ? sliceStageLog(output, stage).log : undefined;
      log = { stage, lines: logExcerpt(part ?? output) };
    } catch {
      log = { stage, error: LOG_UNREADABLE };
    }
  }
  const tests = pipeline?.tests;
  return JSON.stringify(
    {
      provider: "jenkins",
      build: {
        job: run.jobLabel,
        name: run.name,
        number: run.runNumber,
        status: run.status,
        conclusion: run.conclusion,
        commit: run.headSha,
        branch: run.branch ?? null,
        startedAt: run.startedAt,
        updatedAt: run.updatedAt,
        url: run.url,
      },
      stages: (pipeline?.steps ?? []).map(stage => ({
        name: stage.name,
        status: stage.status,
        conclusion: stage.conclusion,
        startedAt: stage.startedAt,
        completedAt: stage.completedAt,
      })),
      // Null when the build has no report, or it isn't known yet.
      tests: tests
        ? {
            passed: tests.passCount,
            failed: tests.failCount,
            skipped: tests.skipCount,
            failures: tests.failed.map(test => ({
              className: test.className,
              name: test.name,
              details: test.details,
              stackTrace: test.stackTrace,
            })),
          }
        : null,
      // The end of the failed stage's log: none when the build didn't fail.
      log,
    },
    null,
    2,
  );
}
