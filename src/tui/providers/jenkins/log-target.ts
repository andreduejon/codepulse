import { isTerminalJenkinsRun } from "../../../core/jenkins/merge";
import { sameNamedBefore, sliceStageLog } from "../../../core/jenkins/stage-log";
import type { JenkinsFailedTest, JenkinsJob, JenkinsJobFetchResult, JenkinsRun } from "../../../core/jenkins/types";
import type { JobLogTarget } from "../shared/job-log-dialog";
import { isWholeBuildEntry, jenkinsBuildSummary, jenkinsLogEntries } from "./build-summary";
import { testFailureText, testLabel } from "./tests";

const STAGE_IN_PARALLEL = "Runs in parallel: the full log, with the other branches' lines";
const STAGE_NOT_IN_LOG = "Not in the log yet: the full log";

/** What a build log reads from the Jenkins provider. */
export interface JenkinsLogReader {
  fetchRunLog: (run: JenkinsRun, signal?: AbortSignal) => Promise<string>;
  fetchJobsForRun: (run: JenkinsRun, signal?: AbortSignal) => Promise<JenkinsJobFetchResult>;
}

/**
 * A Jenkins build in the log viewer at an entry: the full log (its summary, then the console) and each stage's part
 * of the console, ←/→ between them. The summary is read again with the log, so `r` updates a running build. A finished
 * build's console no longer changes: its stages share one read for as long as the viewer is open.
 */
export function jenkinsBuildLogTarget(
  ci: JenkinsLogReader,
  run: JenkinsRun,
  pipeline: JenkinsJob,
  entry: number,
): JobLogTarget {
  const entries = jenkinsLogEntries(pipeline);
  let finishedConsole: Promise<string> | undefined;
  const readConsole = (signal?: AbortSignal): Promise<string> => {
    if (!isTerminalJenkinsRun(run)) return ci.fetchRunLog(run, signal);
    if (!finishedConsole) {
      const read = ci.fetchRunLog(run, signal);
      finishedConsole = read;
      // A failed read is not kept: `r` or the next stage tries again.
      read.catch(() => {
        if (finishedConsole === read) finishedConsole = undefined;
      });
    }
    return finishedConsole;
  };
  return {
    provider: "jenkins",
    job: entries[entry] ?? entries[0],
    run,
    jobs: entries,
    noun: "stage",
    fetchLog: async (current, signal) => {
      const full = await readConsole(signal);
      // The stages are read again with the log while the build runs (the full log's summary always): `r` reaches a
      // stage that started since, and the titles get the newer times.
      const latest =
        isWholeBuildEntry(current) || !isTerminalJenkinsRun(run)
          ? (await ci.fetchJobsForRun(run, signal).catch(() => null))?.jobs[0]
          : undefined;
      const jobs = latest ? jenkinsLogEntries(latest) : undefined;
      if (!isWholeBuildEntry(current)) {
        const stage = sliceStageLog(full, current.name, sameNamedBefore(jobs ?? entries, current.id));
        if (stage.log !== undefined) return jobs ? { log: stage.log, jobs } : stage.log;
        // The title still names the stage, so say why the whole console shows instead, in every view.
        return { log: full, note: stage.missing === "parallel" ? STAGE_IN_PARALLEL : STAGE_NOT_IN_LOG, jobs };
      }
      return { log: full, summary: jenkinsBuildSummary(latest ?? pipeline), jobs };
    },
  };
}

/** A failed test in the log viewer: its error and stack, ←/→ to the build's other failed tests. Null without one. */
export function jenkinsTestFailureTarget(
  run: JenkinsRun,
  failed: readonly JenkinsFailedTest[],
  index: number,
): JobLogTarget | null {
  const entries = failed.map((test, at) => ({ id: `test-${at}`, name: testLabel(test) }));
  const entry = entries[index] ?? entries[0];
  if (!entry) return null;
  return {
    provider: "jenkins",
    job: entry,
    // `o` opens the build's test report.
    run: { name: run.name, runNumber: run.runNumber, url: `${run.url.replace(/\/+$/, "")}/testReport/` },
    jobs: entries,
    noun: "test",
    fetchLog: async current => {
      const test = failed[entries.findIndex(candidate => candidate.id === current.id)];
      return test ? testFailureText(test) : "";
    },
  };
}
