import { createMemo } from "solid-js";
import { isUncommittedHash } from "../../../core/git/types";
import type { SnykScanResult } from "../../../core/snyk/types";
import { useAppState } from "../../context/state";
import { type DetailEntryContext, detailEntry, type ProviderDetailSource } from "../shared/detail-entry";
import { SnykDependenciesTab } from "./deps-tab";
import { SnykDetailTab } from "./detail-tab";
import { SNYK_SEVERITY_LEGEND } from "./legend";
import { findSnykBaseline } from "./scan-diff";
import type { SnykViewMemory } from "./view-memory";
import { VULNERABILITY_LEGEND } from "./vulnerabilities-model";

/** What Snyk hands the detail view; its Vulnerabilities and Dependencies tabs share it. */
export interface SnykDetailSource extends ProviderDetailSource<SnykScanResult> {
  isScanning?: (sha: string) => boolean;
  scanCommit: (sha: string, force?: boolean) => Promise<SnykScanResult | null>;
}

interface SnykTabProps {
  source: SnykDetailSource;
  context: DetailEntryContext;
}

/** What both Snyk tabs share: the scan, Scan, the view memory across tab switches, and the cursor. */
function snykTabProps(props: SnykTabProps) {
  const memory = props.context.memory("snyk", (): SnykViewMemory => ({}));
  return {
    memory,
    get mouseEnabled() {
      return props.context.mouseEnabled;
    },
    get onMouseFocus() {
      return props.context.onMouseFocus;
    },
    get scan() {
      return props.source.getCommitData(props.context.sha) ?? null;
    },
    get contentWidth() {
      return props.context.contentWidth;
    },
    onScan: async () => {
      await props.source.scanCommit(props.context.sha, !!props.source.getCommitData(props.context.sha));
    },
    get loading() {
      return props.source.isScanning?.(props.context.sha) ?? false;
    },
    get workingTree() {
      return isUncommittedHash(props.context.sha);
    },
    /** Like the CI and OpenShift Reload rows, Scan is muted and skipped while Snyk cannot work. */
    get unavailable() {
      return props.context.unavailable("snyk", props.source.status) !== null;
    },
    ...props.context.cursor,
  };
}

function VulnerabilitiesTab(props: SnykTabProps) {
  const { state } = useAppState();
  const tab = snykTabProps(props);
  /** First parent of each loaded commit, to walk back to the nearest scanned one. */
  const firstParents = createMemo(
    () => new Map(state.graphRows().map(row => [row.commit.hash, row.commit.parents[0]] as const)),
  );
  /** The scan Vulnerabilities compares with: the first parent's, or the nearest scanned commit further back. */
  const baseline = () =>
    findSnykBaseline(
      props.context.sha,
      sha => firstParents().get(sha),
      sha => props.source.getCommitData(sha),
    );
  return (
    <SnykDetailTab
      {...tab}
      active={() => state.detailActiveTab() === "snyk"}
      takePendingFilter={() => {
        const query = tab.memory.pendingFilter ?? null;
        tab.memory.pendingFilter = undefined;
        return query;
      }}
      baseline={baseline()}
    />
  );
}

function DependenciesTab(props: SnykTabProps) {
  const { state, actions } = useAppState();
  const tab = snykTabProps(props);
  return (
    <SnykDependenciesTab
      {...tab}
      setDetailCursorShortcut={shortcut => props.context.cursor.setDetailCursorShortcut?.(shortcut)}
      active={() => state.detailActiveTab() === "snyk-deps"}
      onShowVulnerabilities={query => {
        tab.memory.pendingFilter = query;
        actions.setDetailCursorAction(null);
        actions.setDetailActiveTab("snyk");
        actions.setDetailCursorIndex(0);
      }}
    />
  );
}

const hasFindings = (source: SnykDetailSource, sha: string) => (source.getCommitData(sha)?.findings.length ?? 0) > 0;

export const snykVulnerabilitiesDetail = detailEntry<SnykDetailSource>({
  Tab: VulnerabilitiesTab,
  legend: (source, sha) => (hasFindings(source, sha) ? VULNERABILITY_LEGEND : null),
});

export const snykDependenciesDetail = detailEntry<SnykDetailSource>({
  Tab: DependenciesTab,
  legend: (source, sha) => (hasFindings(source, sha) ? SNYK_SEVERITY_LEGEND : null),
});
