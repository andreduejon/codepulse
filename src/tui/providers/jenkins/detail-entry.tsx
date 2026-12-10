import type { ReadArtifacts, ReadFailedStep } from "../../../core/jenkins/run-json";
import type {
  JenkinsCommitData,
  JenkinsFailedTest,
  JenkinsJob,
  JenkinsJobFetchResult,
  JenkinsRun,
} from "../../../core/jenkins/types";
import { scopedMemory } from "../../components/detail-memory";
import { detailEntry, type ProviderDetailSource } from "../shared/detail-entry";
import { JenkinsDetailTab } from "./detail-tab";
import { JENKINS_LEGEND } from "./legend";

/** What Jenkins hands the detail view. */
export interface JenkinsDetailSource extends ProviderDetailSource<JenkinsCommitData> {
  /** A build's stages and test report, read when it is expanded. */
  fetchJobsForRun: (run: JenkinsRun) => Promise<JenkinsJobFetchResult>;
  /** Read one commit again (`Reload commit`). */
  fetchCommitData?: (sha: string, force?: boolean) => Promise<void>;
  /** A build in the log viewer at an entry: 0 is the full log, stage `i` is `i + 1`. */
  onOpenBuild?: (run: JenkinsRun, pipeline: JenkinsJob, entry: number) => void;
  /** A build's console, for `Copy build as JSON`. */
  readConsole?: (run: JenkinsRun, signal?: AbortSignal) => Promise<string>;
  /** A failed stage's failed step and its own log, for `Copy build as JSON`. */
  readFailedStep?: ReadFailedStep;
  /** The files a build archived, for `Copy build as JSON`. */
  readArtifacts?: ReadArtifacts;
  /** A failed test's error and stack in the log viewer, ←/→ to the other failed tests. */
  onOpenTestFailure?: (run: JenkinsRun, failed: JenkinsFailedTest[], index: number) => void;
}

export const jenkinsDetail = detailEntry<JenkinsDetailSource>({
  Tab: props => (
    <JenkinsDetailTab
      mouseEnabled={props.context.mouseEnabled}
      onMouseFocus={props.context.onMouseFocus}
      sha={props.context.sha}
      getCommitData={props.source.getCommitData}
      fetchJobsForRun={props.source.fetchJobsForRun}
      fetchCommitData={props.source.fetchCommitData}
      unavailableReason={props.context.unavailable("jenkins", props.source.status)}
      loading={props.source.status?.kind === "loading"}
      {...props.context.cursor}
      memory={scopedMemory(props.context.memory, "jenkins")}
      onOpenBuild={props.source.onOpenBuild}
      onOpenTestFailure={props.source.onOpenTestFailure}
      readConsole={props.source.readConsole}
      readFailedStep={props.source.readFailedStep}
      readArtifacts={props.source.readArtifacts}
      targetRunId={props.context.target}
      targetColor={props.context.targetColor}
    />
  ),
  legend: (source, sha) => ((source.getCommitData(sha)?.runs.length ?? 0) > 0 ? JENKINS_LEGEND : null),
});
