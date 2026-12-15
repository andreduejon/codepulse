import { createMemo } from "solid-js";
import type { ProviderTreeJob, ProviderTreeRun } from "../../../core/ci/run-tree";
import { JENKINS_BUILD_COPY } from "../../../core/jenkins/copies";
import {
  jenkinsBuildJson,
  type ReadArtifacts,
  type ReadConsole,
  type ReadFailedStep,
} from "../../../core/jenkins/run-json";
import type {
  JenkinsCommitData,
  JenkinsFailedTest,
  JenkinsJob,
  JenkinsJobFetchResult,
  JenkinsRun,
  JenkinsTreeRow,
} from "../../../core/jenkins/types";
import { BUSY } from "../../utils/busy-text";
import { type DetailTabNavProps, useCommitReload } from "../shared/detail-tree";
import { ProviderRunTree } from "../shared/provider-run-tree";
import { jenkinsTestsJob } from "./tests";

export interface JenkinsDetailTabProps extends DetailTabNavProps {
  sha: string;
  getCommitData: (sha: string) => JenkinsCommitData | null;
  fetchJobsForRun: (run: JenkinsRun, signal?: AbortSignal) => Promise<JenkinsJobFetchResult>;
  fetchCommitData?: (sha: string, force?: boolean) => Promise<void>;
  unavailableReason?: string | null;
  loading?: boolean;
  /**
   * Enter on a stage (or the Console row of a build without stages): the build in the log viewer at that entry. Entry 0
   * is the whole build (its summary, then the console), stage `i` is entry `i + 1`; ←/→ move between them.
   */
  onOpenBuild?: (run: JenkinsRun, pipeline: JenkinsJob, entry: number) => void;
  /** A build's console, read for `Copy build as JSON` (its failed stage's end). Without it a build has no copy row. */
  readConsole?: ReadConsole;
  /** A failed stage's failed step and its own log, read first for the copy: a stage in a parallel branch has one too. */
  readFailedStep?: ReadFailedStep;
  /** The files a build archived, listed in the copy. */
  readArtifacts?: ReadArtifacts;
  /** Enter on a failed test: its error and stack in the log viewer, ←/→ to the other failed tests. */
  onOpenTestFailure?: (run: JenkinsRun, failed: JenkinsFailedTest[], index: number) => void;
  /** The build the tab is shown for (the dashboard's event), and its mark's color. */
  targetRunId?: string;
  targetColor?: string;
}

/**
 * The rows under a build, as quiet as the OpenShift tree: each stage with its mark (times are in the log's summary),
 * or one Console row when the build has no stages; then the Tests row, when it has a report.
 */
function buildRows(pipeline: JenkinsJob, buildUrl: string): ProviderTreeJob<JenkinsTreeRow>[] {
  const logRow = (
    entry: number,
    name: string,
    state: Pick<JenkinsJob, "status" | "conclusion" | "completedAt">,
  ): ProviderTreeJob<JenkinsTreeRow> => ({
    id: entry === 0 ? "console" : `stage:${entry}`,
    name,
    status: state.status,
    conclusion: state.conclusion,
    completedAt: state.completedAt,
    steps: [],
    url: buildUrl,
    raw: { kind: "log", pipeline, entry },
  });
  const stages =
    pipeline.steps.length > 0
      ? pipeline.steps.map((stage, index) => logRow(index + 1, stage.name, stage))
      : [logRow(0, "Console", pipeline)];
  return [...stages, ...(pipeline.tests ? [jenkinsTestsJob(pipeline.tests, buildUrl)] : [])];
}

export function JenkinsDetailTab(props: Readonly<JenkinsDetailTabProps>) {
  const data = () => props.getCommitData(props.sha);
  const { busy, reload } = useCommitReload({
    sha: () => props.sha,
    fetchCommitData: props.fetchCommitData,
    loading: () => props.loading,
    unavailable: () => props.unavailableReason,
  });

  const runs = createMemo<ProviderTreeRun<JenkinsRun>[]>(() =>
    (data()?.runs ?? []).map(run => ({
      id: run.id,
      label: run.name,
      status: run.status,
      conclusion: run.conclusion,
      runNumber: run.runNumber,
      updatedAt: run.updatedAt,
      url: run.url,
      raw: run,
    })),
  );

  return (
    <ProviderRunTree
      // Its legend says aborted, as Jenkins does.
      cancelled="aborted"
      mouseEnabled={props.mouseEnabled}
      onMouseFocus={props.onMouseFocus}
      runs={runs()}
      navRef={props.navRef}
      detailCursorIndex={props.detailCursorIndex}
      detailFocused={props.detailFocused}
      setDetailCursorAction={props.setDetailCursorAction}
      setDetailCursorIndex={props.setDetailCursorIndex}
      setDetailCursorShortcut={props.setDetailCursorShortcut}
      fetchJobsForRun={async (run, signal) => {
        const { jobs, error, stale } = await props.fetchJobsForRun(run.raw, signal);
        return { jobs: jobs.flatMap(pipeline => buildRows(pipeline, run.raw.url)), error, ...(stale ? { stale } : {}) };
      }}
      debugSource="Jenkins"
      dataKey={props.sha}
      targetRunId={props.targetRunId}
      targetColor={props.targetColor}
      memory={props.memory}
      // The Tests row opens its first failure, and nothing when every test passed.
      jobAction={job =>
        job.raw.kind === "log" ? "view log" : job.raw.report.failed.length > 0 ? "view failure" : null
      }
      onOpenJobAction={(job, run) => {
        const row = job.raw;
        if (row.kind === "log") props.onOpenBuild?.(run.raw, row.pipeline, row.entry);
        else if (row.report.failed.length > 0) props.onOpenTestFailure?.(run.raw, row.report.failed, 0);
      }}
      onOpenNote={(note, job, run) => {
        const failed = job.raw.kind === "tests" ? job.raw.report.failed : [];
        props.onOpenTestFailure?.(run.raw, failed, Number(note.id));
      }}
      // A finished build whose test report could not be read asks again on Reload.
      jobsFinal={jobs => jobs.every(job => job.raw.kind !== "log" || job.raw.pipeline.tests !== undefined)}
      noteAction="view failure"
      copyRun={
        props.readConsole
          ? {
              copy: JENKINS_BUILD_COPY,
              json: (run, jobs, signal) => {
                const row = jobs.find(job => job.raw.kind === "log")?.raw;
                const pipeline = row?.kind === "log" ? row.pipeline : null;
                return jenkinsBuildJson(
                  run.raw,
                  pipeline,
                  {
                    readConsole: props.readConsole as ReadConsole,
                    readFailedStep: props.readFailedStep,
                    readArtifacts: props.readArtifacts,
                  },
                  signal,
                );
              },
            }
          : undefined
      }
      noteMarks={false}
      summaryLabel="total builds"
      jobsLoadingText={BUSY.fetchingStages}
      reloadBusyText={BUSY.fetchingBuilds}
      noJobsText=""
      onReloadCommit={reload}
      reloadLabel={data() ? "Reload commit" : "Load commit"}
      reloadBusy={busy()}
      reloadEnabled={!props.unavailableReason}
      showSummary={!!data()}
    />
  );
}
