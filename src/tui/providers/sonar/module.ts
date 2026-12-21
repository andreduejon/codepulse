/** Sonar as a provider module. */

import { sonarProvider } from "../../../core/sonar/definition";
import { sonarEvents } from "../../../core/sonar/events";
import { SONAR_ISSUES_TAB } from "../../../core/sonar/id";
import { sonarProjectLookup } from "../../../core/sonar/project-keys";
import { runMark } from "../../components/detail-legend";
import { providerModule } from "../module";
import { type SonarDetailSource, sonarIssuesDetail, sonarQualityGateDetail } from "./detail-entry";
import { sonarGraphColumns } from "./graph-columns";
import { SONAR_HELP } from "./help";
import { SONAR_EVENTS_LEGEND } from "./legend";
import { buildSonarProviderItems, SONAR_SETUP } from "./menu-items";
import { useSonar } from "./use-sonar";

export const sonarModule = providerModule({
  definition: sonarProvider,
  start: ({ state, actions, settings, suspended, adapters }) => {
    const sonar = useSonar({ state, actions, config: settings, suspended, adapters });
    const detailSource: SonarDetailSource = {
      getCommitData: sonar.getCommitData,
      fetchCommitData: sonar.fetchCommitDataForSHA,
      fetchIssues: sonar.fetchIssues,
      server: sonar.server,
      projectCount: sonar.projectCount,
      get status() {
        return state.providerStatusFor(sonarProvider.id);
      },
    };
    return {
      instance: sonar,
      getCommitData: sonar.getCommitData,
      invalidate: sonar.invalidate,
      refresh: sonar.refresh,
      heldEvents: app => {
        const held = sonar.held();
        return sonarEvents(app, held.analyses, held.queued);
      },
      detailSource,
      graphColumns: sonarGraphColumns(sonar),
    };
  },
  colors: theme => ({ bg: theme.sonarBg, fg: theme.sonarFg }),
  setup: SONAR_SETUP,
  lookups: ({ adapters, settings, repo }) => ({ "New project": sonarProjectLookup(adapters, settings, repo) }),
  menuItems: menu => buildSonarProviderItems(menu.settings, menu.update, menu.lastRefresh, menu.tokens),
  detailEntries: { [sonarProvider.id]: sonarQualityGateDetail, [SONAR_ISSUES_TAB]: sonarIssuesDetail },
  help: SONAR_HELP,
  legend: SONAR_EVENTS_LEGEND,
  // How the gate ended; a scan waiting in Sonar's queue is queued (grey), one Sonar has started running (blue).
  eventMark: event =>
    event.status === "pass"
      ? { icon: "✓", color: theme => theme.success, word: "gate passed" }
      : event.status === "fail"
        ? { icon: "✗", color: theme => theme.error, word: "gate failed" }
        : event.status === "running" || event.status === "queued"
          ? runMark(event.status, "cancelled")
          : null,
});
