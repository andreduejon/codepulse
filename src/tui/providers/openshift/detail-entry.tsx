import type { OpenShiftCommitData, OpenShiftResource } from "../../../core/openshift/types";
import { isWarnedNow, type OpenShiftWarning } from "../../../core/openshift/warnings";
import { scopedMemory } from "../../components/detail-memory";
import { detailEntry, type ProviderDetailSource } from "../shared/detail-entry";
import { OpenShiftDetailTab } from "./detail-tab";
import { OpenShiftEventsTab } from "./events-tab";
import { eventsTreeRows } from "./events-tree";
import { eventsLegend, OPENSHIFT_LEGEND, OPENSHIFT_WARNING_LEGEND } from "./legend";

export interface OpenShiftDetailSource extends ProviderDetailSource<OpenShiftCommitData> {
  fetchCommitData?: (sha: string, force?: boolean) => Promise<void>;
  isLoading?: (sha: string) => boolean;
  liveAge?: () => string;
  isFrozen?: () => boolean;
  consoleUrl?: () => string;
  warningIsCached?: (warning: OpenShiftWarning) => boolean;
  warningIsPresent?: (sha: string, warning: OpenShiftWarning) => boolean;
  onOpenResource?: (resource: OpenShiftResource, view?: "events", eventsOnly?: boolean) => void;
}

export const liveListFrozen = (source: OpenShiftDetailSource) =>
  source.status?.kind === "error" && (source.isFrozen?.() ?? false);

export const openshiftDetail = detailEntry<OpenShiftDetailSource>({
  Tab: props => (
    <OpenShiftDetailTab
      mouseEnabled={props.context.mouseEnabled}
      onMouseFocus={props.context.onMouseFocus}
      sha={props.context.sha}
      getCommitData={props.source.getCommitData}
      fetchCommitData={props.source.fetchCommitData}
      isLoading={props.source.isLoading}
      liveAge={props.source.liveAge}
      consoleUrl={props.source.consoleUrl}
      memory={scopedMemory(props.context.memory, "openshift")}
      onOpenResource={props.source.onOpenResource}
      targetResourceId={props.context.target}
      targetColor={props.context.targetColor}
      isCached={props.source.warningIsCached}
      unavailableReason={props.context.unavailable("openshift", props.source.status)}
      liveUnavailable={liveListFrozen(props.source)}
      loading={props.source.status?.kind === "loading"}
      {...props.context.cursor}
    />
  ),
  legend: (source, sha) => {
    const data = source.getCommitData(sha);
    const resources = (data?.namespaces ?? []).flatMap(ns => [
      ...ns.deployments,
      ...ns.deploymentConfigs,
      ...ns.pods,
      ...ns.builds,
      ...ns.imageStreamTags,
    ]);
    if (resources.length === 0) return null;
    const warnings = data?.warnings ?? [];
    const isCached = source.warningIsCached ?? (() => false);
    // `!` is explained only when a row shows it.
    const warned = resources.some(resource => isWarnedNow(resource, warnings, isCached));
    return warned ? [...OPENSHIFT_LEGEND, OPENSHIFT_WARNING_LEGEND] : OPENSHIFT_LEGEND;
  },
});

export const openshiftEventsDetail = detailEntry<OpenShiftDetailSource>({
  Tab: props => (
    <OpenShiftEventsTab
      mouseEnabled={props.context.mouseEnabled}
      onMouseFocus={props.context.onMouseFocus}
      sha={props.context.sha}
      getCommitData={props.source.getCommitData}
      fetchCommitData={props.source.fetchCommitData}
      isLoading={props.source.isLoading}
      liveAge={props.source.liveAge}
      unavailableReason={props.context.unavailable("openshift", props.source.status)}
      liveUnavailable={liveListFrozen(props.source)}
      loading={props.source.status?.kind === "loading"}
      consoleUrl={props.source.consoleUrl}
      memory={scopedMemory(props.context.memory, "openshift")}
      isCached={props.source.warningIsCached}
      isPresent={warning => props.source.warningIsPresent?.(props.context.sha, warning) ?? true}
      onOpenResource={(resource, options) => props.source.onOpenResource?.(resource, "events", options.eventsOnly)}
      target={props.context.target}
      targetColor={props.context.targetColor}
      {...props.context.cursor}
    />
  ),
  legend: (source, sha) => {
    const data = source.getCommitData(sha);
    if (!data) return null;
    return eventsLegend(
      eventsTreeRows(data.warnings ?? [], {
        isPresent: warning => source.warningIsPresent?.(sha, warning) ?? true,
        isCached: warning => source.warningIsCached?.(warning) ?? false,
        collapsed: new Set(),
        normal: data.normalEvents ?? [],
        failures: data.failures ?? [],
      }),
    );
  },
});
