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

export interface JenkinsDetailSource extends ProviderDetailSource<JenkinsCommitData> {
  fetchJobsForRun: (run: JenkinsRun) => Promise<JenkinsJobFetchResult>;
  fetchCommitData?: (sha: string, force?: boolean) => Promise<void>;
  onOpenBuild?: (run: JenkinsRun, pipeline: JenkinsJob, entry: number) => void;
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
      targetRunId={props.context.target}
      targetColor={props.context.targetColor}
    />
  ),
  legend: (source, sha) => ((source.getCommitData(sha)?.runs.length ?? 0) > 0 ? JENKINS_LEGEND : null),
});
