import { createMemo, createSignal } from "solid-js";
import type {
  JenkinsCommitData,
  JenkinsFailedTest,
  JenkinsJob,
  JenkinsJobFetchResult,
  JenkinsRun,
  JenkinsTreeRow,
} from "../../../core/jenkins/types";
import type { DetailMemory } from "../../components/detail-memory";
import type { DetailNavRef } from "../../components/detail-types";
import { BUSY } from "../../utils/busy-text";
import type { RowShortcut } from "../shared/open-row";
import { ProviderRunTree, type ProviderTreeJob, type ProviderTreeRun } from "../shared/provider-run-tree";
import { jenkinsTestsJob } from "./tests";

export interface JenkinsDetailTabProps {
  mouseEnabled?: boolean;
  onMouseFocus?: () => void;
  sha: string;
  getCommitData: (sha: string) => JenkinsCommitData | null;
  fetchJobsForRun: (run: JenkinsRun, signal?: AbortSignal) => Promise<JenkinsJobFetchResult>;
  fetchCommitData?: (sha: string, force?: boolean) => Promise<void>;
  unavailableReason?: string | null;
  loading?: boolean;
  /** Keeps open runs and loaded jobs while the tab is not shown (another tab, the other layout). */
  memory?: DetailMemory;
  navRef?: DetailNavRef;
  detailCursorIndex: () => number;
  detailFocused: () => boolean;
  setDetailCursorAction: (action: string | null) => void;
  setDetailCursorIndex: (idx: number) => void;
  setDetailCursorShortcut?: (shortcut: RowShortcut | null) => void;
  /**
   * Enter on a stage (or the Console row of a build without stages): the build in the log viewer at that entry. Entry 0
   * is the whole build (its summary, then the console), stage `i` is entry `i + 1`; ←/→ move between them.
   */
  onOpenBuild?: (run: JenkinsRun, pipeline: JenkinsJob, entry: number) => void;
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
  const [reloadBusy, setReloadBusy] = createSignal(false);

  const runs = createMemo<ProviderTreeRun<JenkinsRun>[]>(() =>
    (data()?.runs ?? []).map(run => ({
      id: run.id,
      label: run.name,
      status: run.status,
      conclusion: run.conclusion,
      runNumber: run.runNumber,
      startedAt: run.startedAt,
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
        const { jobs, error } = await props.fetchJobsForRun(run.raw, signal);
        return { jobs: jobs.flatMap(pipeline => buildRows(pipeline, run.raw.url)), error };
      }}
      debugSource="Jenkins"
      dataKey={props.sha}
      targetRunId={props.targetRunId}
      targetColor={props.targetColor}
      memory={props.memory}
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
      noteMarks={false}
      summaryLabel="total builds"
      jobsLoadingText={BUSY.fetchingStages}
      reloadBusyText={BUSY.fetchingBuilds}
      noJobsText=""
      onReloadCommit={async () => {
        if (reloadBusy() || props.unavailableReason) return;
        setReloadBusy(true);
        try {
          await props.fetchCommitData?.(props.sha, true);
        } finally {
          setReloadBusy(false);
        }
      }}
      reloadLabel={data() ? "Reload commit" : "Load commit"}
      reloadBusy={reloadBusy() || !!props.loading}
      reloadEnabled={!props.unavailableReason}
      showSummary={!!data()}
    />
  );
}
