import { SONAR_ID } from "../../../core/sonar/id";
import type { SonarService } from "../../../core/sonar/service";
import type { SonarCommitData } from "../../../core/sonar/types";
import { scopedMemory } from "../../components/detail-memory";
import { detailEntry, type ProviderDetailSource } from "../shared/detail-entry";
import { SonarIssuesTab } from "./issues-tab";
import { SONAR_GATE_LEGEND, SONAR_ISSUES_LEGEND, SONAR_QUEUED_LEGEND } from "./legend";
import { SonarQualityGateTab } from "./quality-gate-tab";

/** What Sonar hands the detail view; its Quality and Issues tabs share it. */
export interface SonarDetailSource extends ProviderDetailSource<SonarCommitData> {
  /** Read every branch again (`Reload commit`). */
  fetchCommitData: (sha: string, force?: boolean) => Promise<void>;
  fetchIssues: SonarService["fetchIssues"];
  server: () => string;
}

const hasAnalyses = (source: SonarDetailSource, sha: string) => (source.getCommitData(sha)?.analyses.length ?? 0) > 0;

export const sonarQualityGateDetail = detailEntry<SonarDetailSource>({
  Tab: props => (
    <SonarQualityGateTab
      sha={props.context.sha}
      getCommitData={props.source.getCommitData}
      fetchCommitData={props.source.fetchCommitData}
      unavailableReason={props.context.unavailable(SONAR_ID, props.source.status)}
      loading={props.source.status?.kind === "loading"}
      failed={props.source.status?.kind === "error"}
      mouseEnabled={props.context.mouseEnabled}
      onMouseFocus={props.context.onMouseFocus}
      target={props.context.target}
      targetColor={props.context.targetColor}
      memory={scopedMemory(props.context.memory, SONAR_ID)}
      {...props.context.cursor}
    />
  ),
  // A queued scan's `●` too, when the commit has one.
  legend: (source, sha) => {
    const data = source.getCommitData(sha);
    if (!data) return null;
    return [
      ...(data.analyses.length > 0 ? SONAR_GATE_LEGEND : []),
      ...(data.queued.length > 0 ? SONAR_QUEUED_LEGEND : []),
    ];
  },
});

export const sonarIssuesDetail = detailEntry<SonarDetailSource>({
  Tab: props => (
    <SonarIssuesTab
      sha={props.context.sha}
      getCommitData={props.source.getCommitData}
      fetchIssues={props.source.fetchIssues}
      server={props.source.server}
      unknown={
        props.source.status?.kind === "error" ||
        props.source.status?.kind === "loading" ||
        props.context.unavailable(SONAR_ID, props.source.status) !== null
      }
      mouseEnabled={props.context.mouseEnabled}
      onMouseFocus={props.context.onMouseFocus}
      fetchCommitData={props.source.fetchCommitData}
      loading={props.source.status?.kind === "loading"}
      unavailableReason={props.context.unavailable(SONAR_ID, props.source.status)}
      contentWidth={props.context.contentWidth}
      memory={scopedMemory(props.context.memory, SONAR_ID)}
      {...props.context.cursor}
    />
  ),
  legend: (source, sha) => (hasAnalyses(source, sha) ? SONAR_ISSUES_LEGEND : null),
});
