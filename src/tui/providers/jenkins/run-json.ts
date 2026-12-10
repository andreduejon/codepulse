/**
 * A Jenkins build as JSON to copy (`Copy build as JSON`): the build, its stages, its test report with the failed
 * tests, and where its failed stage first went wrong and how it ended. The stage's failed step's own log, from the
 * Pipeline REST API, as Jenkins's Stage View shows it (a stage in a parallel branch too). Without it, the stage's part
 * of the console, or the whole console when the stage has no part of its own.
 */

import { isAbortError } from "../../../core/abort";
import type { JenkinsFailedStep, JenkinsJob, JenkinsRun } from "../../../core/jenkins/types";
import { categorize } from "../../../core/status";
import { failureExcerpt, LOG_UNREADABLE, type LogExcerpt } from "../shared/log-excerpt";
import { sliceStageLog } from "./stage-log";

/** The build's console, read for the copy. */
export type ReadConsole = (run: JenkinsRun, signal?: AbortSignal) => Promise<string>;
/** A stage's first failed step and its own log, or null when Jenkins has none to give. */
export type ReadFailedStep = (
  run: JenkinsRun,
  stageId: string,
  signal?: AbortSignal,
) => Promise<JenkinsFailedStep | null>;

/** What the copy reads a failed build's log from. */
export interface BuildLogReaders {
  readConsole: ReadConsole;
  readFailedStep?: ReadFailedStep;
}

/** Where the log's lines come from, so a reader knows what `firstError.line` counts in. */
type LogSource = "step log" | "step log, its last 10 KB" | "stage's part of the console" | "whole console";

type BuildLog =
  | ({
      stage: string | null;
      source: LogSource;
      step?: { name: string; command: string | null; error: string | null };
    } & LogExcerpt)
  | { stage: string | null; error: string }
  | null;

export async function jenkinsBuildJson(
  run: JenkinsRun,
  pipeline: JenkinsJob | null,
  readers: BuildLogReaders,
  signal?: AbortSignal,
): Promise<string> {
  const failedStage = pipeline?.steps.find(stage => categorize(stage.status, stage.conclusion) === "fail");
  const failed = categorize(run.status, run.conclusion) === "fail";
  let log: BuildLog = null;
  if (failed) {
    const stage = failedStage?.name ?? null;
    try {
      // The step's own log first: one that can't be read still leaves the console.
      const step =
        failedStage && readers.readFailedStep
          ? await readers.readFailedStep(run, failedStage.id, signal).catch((err: unknown) => {
              if (isAbortError(err, signal)) throw err;
              return null;
            })
          : null;
      const about = step ? { step: { name: step.name, command: step.command, error: step.error } } : {};
      if (step?.log.trim()) {
        const source: LogSource = step.cut ? "step log, its last 10 KB" : "step log";
        log = { stage, source, ...about, ...failureExcerpt(step.log) };
      } else {
        const output = await readers.readConsole(run, signal);
        const part = stage ? sliceStageLog(output, stage).log : undefined;
        const source: LogSource = part === undefined ? "whole console" : "stage's part of the console";
        log = { stage, source, ...about, ...failureExcerpt(part ?? output) };
      }
    } catch (err) {
      if (isAbortError(err, signal)) throw err;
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
      // The failed stage, from its log: none when the build didn't fail.
      log,
    },
    null,
    2,
  );
}
