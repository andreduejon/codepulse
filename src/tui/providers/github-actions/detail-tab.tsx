import { createMemo } from "solid-js";
import type {
  GitHubCommitData,
  GitHubJob,
  GitHubJobFetchResult,
  GitHubStep,
  GitHubWorkflowRun,
} from "../../../core/github/types";
import { BUSY } from "../../utils/busy-text";
import { type DetailTabNavProps, useCommitReload } from "../shared/detail-tree";
import {
  ProviderRunTree,
  type ProviderTreeJob,
  type ProviderTreeRun,
  type ProviderTreeStep,
} from "../shared/provider-run-tree";
import { annotationNotes } from "./annotations";

export interface ActionsDetailTabProps extends DetailTabNavProps {
  sha: string;
  getCommitData: (sha: string) => GitHubCommitData | null;
  fetchJobsForRun: (run: GitHubWorkflowRun, signal?: AbortSignal) => Promise<GitHubJobFetchResult>;
  fetchCommitData?: (sha: string, force?: boolean) => Promise<void>;
  unavailableReason?: string | null;
  loading?: boolean;
  onOpenJobLog?: (job: GitHubJob, run: GitHubWorkflowRun, jobs?: GitHubJob[], search?: string) => void;
  targetRunId?: string;
  targetColor?: string;
}

const mapStep = (step: GitHubStep, idx: number): ProviderTreeStep => ({
  id: `${step.number}:${idx}`,
  name: step.name,
  status: step.status,
  conclusion: step.conclusion,
});

const mapJob = (job: GitHubJob, runUrl: string | undefined): ProviderTreeJob<GitHubJob> => ({
  id: String(job.id),
  name: job.name,
  status: job.status,
  conclusion: job.conclusion,
  completedAt: job.completedAt,
  steps: job.steps.map(mapStep),
  url: runUrl ? `${runUrl}/job/${job.id}` : undefined,
  notes: annotationNotes(job.annotations ?? []),
  notesLabel: "Annotations",
  attempt: job.runAttempt,
  raw: job,
});

export function ActionsDetailTab(props: Readonly<ActionsDetailTabProps>) {
  const actionsData = () => props.getCommitData(props.sha);
  const { busy, reload } = useCommitReload({
    sha: () => props.sha,
    fetchCommitData: props.fetchCommitData,
    loading: () => props.loading,
    unavailable: () => props.unavailableReason,
  });

  const runs = createMemo<ProviderTreeRun<GitHubWorkflowRun>[]>(() =>
    (actionsData()?.runs ?? []).map(run => ({
      id: String(run.id),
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
        return { jobs: jobs.map(job => mapJob(job, run.url)), error };
      }}
      debugSource="GitHub"
      dataKey={props.sha}
      targetRunId={props.targetRunId}
      targetColor={props.targetColor}
      memory={props.memory}
      onOpenJobAction={(job, run, jobs) => props.onOpenJobLog?.(job.raw, run.raw, jobs?.map(e => e.raw) ?? [])}
      onOpenNote={(note, job, run, jobs) =>
        props.onOpenJobLog?.(
          job.raw,
          run.raw,
          jobs.map(e => e.raw),
          note.search,
        )
      }
      noteAction="view in log"
      summaryLabel="total workflow runs"
      jobsLoadingText={BUSY.fetchingJobs}
      reloadBusyText={BUSY.fetchingRuns}
      noJobsText=""
      onReloadCommit={reload}
      reloadLabel={actionsData() ? "Reload commit" : "Load commit"}
      reloadBusy={busy()}
      reloadEnabled={!props.unavailableReason}
      showSummary={!!actionsData()}
    />
  );
}
