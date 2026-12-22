/**
 * A Jenkins build as JSON to copy (`Copy build as JSON`): the build, its stages, its test report with the failed
 * tests, where each failed stage first went wrong and how it ended, and the files it archived. A stage's failed
 * step's own log, from the Pipeline REST API, as Jenkins's Stage View shows it (a stage in a parallel branch too).
 * Without it, the stage's part of the console, or the whole console when the stage has no part of its own.
 */

import { isAbortError } from "../abort";
import { ARTIFACTS_UNREADABLE, listedArtifacts } from "../ci/artifacts";
import { failureExcerpt, LOG_UNREADABLE, type LogExcerpt, type LogOrigin, logOrigin } from "../ci/log-excerpt";
import { mapLimited } from "../limited";
import { categorize } from "../status";
import { sameNamedBefore, sliceStageLog } from "./stage-log";
import type { JenkinsArtifact, JenkinsFailedStep, JenkinsJob, JenkinsRun } from "./types";

/** The build's console, read for the copy. */
export type ReadConsole = (run: JenkinsRun, signal?: AbortSignal) => Promise<string>;
/** A stage's first failed step and its own log, or null when Jenkins has none to give. */
export type ReadFailedStep = (
  run: JenkinsRun,
  stageId: string,
  signal?: AbortSignal,
) => Promise<JenkinsFailedStep | null>;
/** The files a build archived. */
export type ReadArtifacts = (run: JenkinsRun, signal?: AbortSignal) => Promise<JenkinsArtifact[]>;

/** What the copy reads a build's log and artifacts from. */
export interface BuildReaders {
  readConsole: ReadConsole;
  readFailedStep?: ReadFailedStep;
  readArtifacts?: ReadArtifacts;
}

type BuildLog =
  | ({ stage: string | null } & LogOrigin & {
        step?: { name: string; command: string | null; error: string | null };
      } & LogExcerpt)
  | { stage: string | null; error: string };

/** How many failed stages' steps are read at a time: parallel branches can fail together. */
const STAGES_AT_ONCE = 3;

/** A failed stage's log: its failed step's own, else the stage's part of the console, else the whole console. */
async function failedStageLog(
  run: JenkinsRun,
  failedStage: JenkinsJob["steps"][number] | undefined,
  readers: BuildReaders,
  signal?: AbortSignal,
  /** Which of the stages named alike it is (`sameNamedBefore`). */
  occurrence = 0,
): Promise<BuildLog> {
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
    if (step?.log.trim())
      return {
        stage,
        ...logOrigin("step log", step.cut ? "last 10 KB" : undefined),
        ...about,
        ...failureExcerpt(step.log),
      };
    const output = await readers.readConsole(run, signal);
    const part = stage ? sliceStageLog(output, stage, occurrence).log : undefined;
    return {
      stage,
      ...logOrigin(part === undefined ? "whole console" : "stage's part of the console"),
      ...about,
      ...failureExcerpt(part ?? output),
    };
  } catch (err) {
    if (isAbortError(err, signal)) throw err;
    return { stage, error: LOG_UNREADABLE };
  }
}

/** A finished build's archived files, failure evidence first; null while it runs (it archives them at its end). */
async function buildArtifacts(run: JenkinsRun, readers: BuildReaders, signal?: AbortSignal) {
  if (!readers.readArtifacts || run.status !== "completed") return null;
  try {
    const all = await readers.readArtifacts(run, signal);
    return {
      total: all.length,
      access: "the URLs need a Jenkins login",
      items: listedArtifacts(all, artifact => artifact.path),
    };
  } catch (err) {
    if (isAbortError(err, signal)) throw err;
    return { error: ARTIFACTS_UNREADABLE };
  }
}

export async function jenkinsBuildJson(
  run: JenkinsRun,
  pipeline: JenkinsJob | null,
  readers: BuildReaders,
  signal?: AbortSignal,
): Promise<string> {
  const failedStages = (pipeline?.steps ?? []).filter(stage => categorize(stage.status, stage.conclusion) === "fail");
  const failed = categorize(run.status, run.conclusion) === "fail";
  // The console is read once, for every stage that needs it.
  let consoleRead: Promise<string> | undefined;
  const reading: BuildReaders = {
    ...readers,
    readConsole: (build, consoleSignal) => {
      consoleRead ??= readers.readConsole(build, consoleSignal);
      return consoleRead;
    },
  };
  // A build that failed with no failed stage (before its first) is read whole.
  const stages = failedStages.length > 0 ? failedStages : [undefined];
  const [logs, artifacts] = await Promise.all([
    // A stage can fail in a build that passes (`catchError` with buildResult SUCCESS): its log is read too.
    failed || failedStages.length > 0
      ? mapLimited(stages, STAGES_AT_ONCE, stage =>
          failedStageLog(run, stage, reading, signal, stage ? sameNamedBefore(pipeline?.steps ?? [], stage.id) : 0),
        )
      : [],
    buildArtifacts(run, readers, signal),
  ]);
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
      // Each failed stage, from its log: none when the build didn't fail.
      logs,
      // The files the build archived (screenshots, reports): null while it runs.
      artifacts,
    },
    null,
    2,
  );
}
