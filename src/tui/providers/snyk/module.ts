/** Snyk as a provider module: it scans branch tips on its own, so it has nothing to fetch again on Reload. */

import { snykProvider } from "../../../core/snyk/definition";
import { snykRequirements } from "../../../core/snyk/requirements";
import { isStaleSnykScan } from "../../../core/snyk/stale-scans";
import type { SnykScanResult } from "../../../core/snyk/types";
import type { TabNotice } from "../../types/tab-notice";
import { severityColor } from "../../utils/severity";
import { providerModule } from "../module";
import { type SnykDetailSource, snykDependenciesDetail, snykVulnerabilitiesDetail } from "./detail-entry";
import { SNYK_PARTIAL_TIP, snykGraphColumns, snykScanTimeTip } from "./graph-columns";
import { SNYK_HELP } from "./help";
import { SNYK_SEVERITY_LEGEND } from "./legend";
import { buildSnykProviderItems, SNYK_SETUP } from "./menu-items";
import { snykKeptCompleteNotice, snykPartialScanNotice, snykProjectNotice } from "./project-notice";
import { useSnyk } from "./use-snyk";

const DEPENDENCIES_TAB = "snyk-deps";

/**
 * What a scan left out, or which projects it couldn't read: under the tab that shows them. A commit whose stale rescan
 * came back partial says it kept its last complete scan.
 */
export function snykTabNotice(scan: SnykScanResult | null, tab: string, keptComplete = false): TabNotice | null {
  if (!scan) return null;
  const notice =
    tab === DEPENDENCIES_TAB
      ? snykProjectNotice(scan.dependencyProjects)
      : tab === snykProvider.id
        ? keptComplete
          ? snykKeptCompleteNotice()
          : snykPartialScanNotice(scan)
        : null;
  return notice ? { ...notice, key: `${tab}:${scan.sha}:${scan.scannedAt}`, fromStatus: false } : null;
}

export const snykModule = providerModule({
  definition: snykProvider,
  start: ({ state, actions, settings, suspended, adapters, tokenVariables }) => {
    const snyk = useSnyk({ state, actions, config: settings, suspended, adapters, withheld: tokenVariables });
    const detailSource: SnykDetailSource = {
      getCommitData: snyk.getCommitData,
      getSummary: snyk.getSummary,
      isScanning: snyk.isScanning,
      isReading: snyk.isReading,
      readCachedScan: snyk.readCachedScan,
      firstParentOf: snyk.firstParentOf,
      scanCommit: snyk.scanCommit,
      get status() {
        return state.providerStatusFor(snykProvider.id);
      },
    };
    return {
      instance: snyk,
      getCommitData: snyk.getCommitData,
      invalidate: snyk.invalidate,
      onReload: snyk.rescanStale,
      detailSource,
      graphColumns: snykGraphColumns(snyk, () => settings().staleAfterDays),
      // A scan that failed in another view must not pass silently.
      backgroundError: () => {
        const message = snyk.backgroundError();
        return message ? { message, dismiss: snyk.dismissBackgroundError } : null;
      },
      tabNotice: (sha, tab) => snykTabNotice(snyk.getCommitData(sha), tab, snyk.keptComplete(sha)),
      // Its tab shows the event's scan: read it from the cache when the graph holds it not.
      onDashboardSelect: event => void snyk.readCachedScan(event.sha),
      // A scan older than the setting: its time in the warning colour, as in the Snyk view.
      staleEventTip: (event, now) =>
        isStaleSnykScan(event.time, now, settings().staleAfterDays) ? snykScanTimeTip(event.time, true) : null,
    };
  },
  colors: theme => ({ bg: theme.snykBg, fg: theme.snykFg }),
  setup: SNYK_SETUP,
  menuItems: menu =>
    buildSnykProviderItems(menu.settings, menu.state.branches, undefined, menu.update, menu.lastRefresh, menu.tokens),
  requirements: (files, adapters) =>
    snykRequirements(
      files,
      tool => adapters.checkTool(tool, files),
      tool => adapters.locateTool(tool, files),
    ),
  detailEntries: { [snykProvider.id]: snykVulnerabilitiesDetail, [DEPENDENCIES_TAB]: snykDependenciesDetail },
  help: SNYK_HELP,
  legend: SNYK_SEVERITY_LEGEND,
  // A scan's mark is its highest severity; a clean scan has none.
  eventMark: event => {
    const severity = event.severity;
    return severity
      ? { icon: "▲", color: theme => severityColor(theme, severity), word: `highest severity: ${severity}` }
      : null;
  },
  partialTip: SNYK_PARTIAL_TIP,
});
