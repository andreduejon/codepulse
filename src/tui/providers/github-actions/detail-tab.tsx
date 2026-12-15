/**
 * GitHub Actions detail tab, on the shared run tree (`ProviderRunTree`):
 *   - A run row: its workflow, number, attempt, age and mark. Enter expands it and reads its jobs.
 *   - A job that passed is one row; a failed or running one lists its steps and annotations.
 *   - Enter on a job opens its log; on an annotation, the log with its message searched.
 *
 * Receives props directly (not via useContext) because this component may be
 * rendered during setup before the AppStateContext.Provider mounts (AGENTS.md rule 5).
 */
import { createMemo } from "solid-js";
import type { ProviderTreeJob, ProviderTreeRun, ProviderTreeStep } from "../../../core/ci/run-tree";
import { GITHUB_RUN_COPY } from "../../../core/github/copies";
import { githubRunJson, type ReadJobLog, type ReadRunArtifacts, runPage } from "../../../core/github/run-json";
import type {
  GitHubCommitData,
  GitHubJob,
  GitHubJobFetchResult,
  GitHubStep,
  GitHubWorkflowRun,
} from "../../../core/github/types";
import { BUSY } from "../../utils/busy-text";
import { type DetailTabNavProps, useCommitReload } from "../shared/detail-tree";
import { ProviderRunTree } from "../shared/provider-run-tree";
import { annotationNotes } from "./annotations";

export interface ActionsDetailTabProps extends DetailTabNavProps {
  /** SHA of the selected commit. */
  sha: string;
  /** Get all CI data for the commit (run list). */
  getCommitData: (sha: string) => GitHubCommitData | null;
  /**
   * Fetch full job details (with steps) for a run on demand.
   * Called when the user expands a run entry. Checks cache first.
   */
  fetchJobsForRun: (run: GitHubWorkflowRun, signal?: AbortSignal) => Promise<GitHubJobFetchResult>;
  /** Fetch CI data for the selected SHA. `force` re-queries even if already loaded. */
  fetchCommitData?: (sha: string, force?: boolean) => Promise<void>;
  /**
   * When set, the provider is enabled but not yet available (e.g. missing
   * token or no GitHub remote).  The tab shows setup guidance instead of
   * run data.  The string is the human-readable reason from providerStatus.
   */
  unavailableReason?: string | null;
  /**
   * True while the initial CI data fetch is in-flight.  Shown as a loading
   * indicator in the fallback so the user doesn't see "No CI data for this
   * commit" before the request has even completed.
   */
  loading?: boolean;
  /** A job's log, read for `Copy run as JSON` (a failed job's end). Without it the run has no copy row. */
  /** The artifacts a run uploaded, listed in the copy. */
  readRunArtifacts?: ReadRunArtifacts;
  readJobLog?: ReadJobLog;
  /** Called when Enter is pressed on a job (or an annotation, with its message to search) — opens the log dialog. */
  onOpenJobLog?: (job: GitHubJob, run: GitHubWorkflowRun, jobs?: GitHubJob[], search?: string) => void;
  /** The run the tab is shown for (the dashboard's event), and its mark's color. */
  targetRunId?: string;
  targetColor?: string;
}

const mapStep = (step: GitHubStep, idx: number): ProviderTreeStep => ({
  id: `${step.number}:${idx}`,
  name: step.name,
  status: step.status,
  conclusion: step.conclusion,
});

/** GitHub's job page hangs off its run's page, here and on GitHub Enterprise. */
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
      // Its page, not an attempt's: its jobs' and attempts' pages hang off it.
      url: runPage(run) ?? undefined,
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
        const { jobs, error, stale } = await props.fetchJobsForRun(run.raw, signal);
        return { jobs: jobs.map(job => mapJob(job, run.url)), error, ...(stale ? { stale } : {}) };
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
      copyRun={
        props.readJobLog
          ? {
              copy: GITHUB_RUN_COPY,
              json: (run, jobs, signal, jobsError) => {
                const readLog = props.readJobLog as ReadJobLog;
                return githubRunJson(
                  run.raw,
                  jobs.map(job => job.raw),
                  { readLog, readArtifacts: props.readRunArtifacts },
                  signal,
                  jobsError,
                );
              },
            }
          : undefined
      }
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
