import { createEffect } from "solid-js";
import { isUncommittedHash } from "../../../core/git/types";
import type { SnykScanResult, SnykScanSummary } from "../../../core/snyk/types";
import { useAppState } from "../../context/state";
import { type DetailEntryContext, detailEntry, type ProviderDetailSource } from "../shared/detail-entry";
import { SnykDependenciesTab } from "./deps-tab";
import { SnykDetailTab } from "./detail-tab";
import { SNYK_SEVERITY_LEGEND } from "./legend";
import { compareSnykScans, findSnykBaseline } from "./scan-diff";
import type { SnykViewMemory } from "./view-memory";
import { VULNERABILITY_LEGEND } from "./vulnerabilities-model";

/** What Snyk hands the detail view; its Vulnerabilities and Dependencies tabs share it. */
export interface SnykDetailSource extends ProviderDetailSource<SnykScanResult> {
  /** What a commit's badge shows: the graph holds only this of a cached scan until a tab reads the scan. */
  getSummary?: (sha: string) => SnykScanSummary | null;
  isScanning?: (sha: string) => boolean;
  /** Whether a commit's cached scan is being read. */
  isReading?: (sha: string) => boolean;
  /** Reads a commit's cached scan, for a tab that shows it. */
  readCachedScan?: (sha: string) => Promise<void>;
  /** A loaded commit's first parent, to walk back to the scan NEW and FIXED compare with. */
  firstParentOf?: (sha: string) => string | undefined;
  scanCommit: (sha: string, force?: boolean) => Promise<SnykScanResult | null>;
}

/** Whether a commit was scanned: its scan held, or what the cache keeps of it. */
const scanned = (source: SnykDetailSource, sha: string) => !!(source.getCommitData(sha) ?? source.getSummary?.(sha));

/** Where the scan NEW and FIXED compare with is: the first parent's, or the nearest scanned commit further back. */
const baselineAt = (source: SnykDetailSource, sha: string) =>
  findSnykBaseline(
    sha,
    at => source.firstParentOf?.(at),
    at => (scanned(source, at) ? at : null),
  );

/** The scan NEW and FIXED compare with, once it is read. */
function baselineOf(source: SnykDetailSource, sha: string) {
  const at = baselineAt(source, sha);
  const scan = at && source.getCommitData(at.sha);
  return at && scan ? { ...at, scan } : null;
}

/** A commit's cached scan, read while a tab shows it: the graph holds only its counts. */
function readWhenShown(source: SnykDetailSource, sha: () => string | undefined) {
  createEffect(() => {
    const at = sha();
    if (at && !source.getCommitData(at) && source.getSummary?.(at)) void source.readCachedScan?.(at);
  });
}

interface SnykTabProps {
  source: SnykDetailSource;
  context: DetailEntryContext;
}

/** What both Snyk tabs share: the scan, Scan, the view memory across tab switches, and the cursor. */
function snykTabProps(props: SnykTabProps) {
  const memory = props.context.memory("snyk", (): SnykViewMemory => ({}));
  readWhenShown(props.source, () => props.context.sha);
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
      await props.source.scanCommit(props.context.sha, scanned(props.source, props.context.sha));
    },
    get loading() {
      return props.source.isScanning?.(props.context.sha) ?? false;
    },
    get reading() {
      return props.source.isReading?.(props.context.sha) ?? false;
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
  // Its scan is read too: NEW and FIXED show once it is there.
  readWhenShown(props.source, () => baselineAt(props.source, props.context.sha)?.sha);
  return (
    <SnykDetailTab
      {...tab}
      active={() => state.detailActiveTab() === "snyk"}
      takePendingFilter={() => {
        const query = tab.memory.pendingFilter ?? null;
        tab.memory.pendingFilter = undefined;
        return query;
      }}
      baseline={baselineOf(props.source, props.context.sha)}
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

/** Whether the tab shows FIXED: what an earlier scan found that this one no longer has. */
function hasFixed(source: SnykDetailSource, sha: string) {
  const scan = source.getCommitData(sha);
  const baseline = scan && baselineOf(source, sha);
  return !!baseline && (compareSnykScans(scan, baseline.scan)?.fixed.length ?? 0) > 0;
}

export const snykVulnerabilitiesDetail = detailEntry<SnykDetailSource>({
  Tab: VulnerabilitiesTab,
  // FIXED rows carry the same marks as the findings, also on a commit that has none left.
  legend: (source, sha) => (hasFindings(source, sha) || hasFixed(source, sha) ? VULNERABILITY_LEGEND : null),
});

export const snykDependenciesDetail = detailEntry<SnykDetailSource>({
  Tab: DependenciesTab,
  legend: (source, sha) => (hasFindings(source, sha) ? SNYK_SEVERITY_LEGEND : null),
});
