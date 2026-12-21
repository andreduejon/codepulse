/** Jenkins as a provider module. */

import { jenkinsProvider } from "../../../core/jenkins/definition";
import { jenkinsEvents } from "../../../core/jenkins/events";
import { JENKINS_ID } from "../../../core/jenkins/id";
import { jenkinsJobLookup } from "../../../core/jenkins/job-list";
import type { JenkinsFailedTest, JenkinsJob, JenkinsRun } from "../../../core/jenkins/types";
import { runMark } from "../../components/detail-legend";
import { providerModule } from "../module";
import { ciGraphColumns } from "../shared/ci-columns";
import { type JenkinsDetailSource, jenkinsDetail } from "./detail-entry";
import { JENKINS_HELP } from "./help";
import { JENKINS_LEGEND } from "./legend";
import { jenkinsBuildLogTarget, jenkinsTestFailureTarget } from "./log-target";
import { buildJenkinsProviderItems, JENKINS_SETUP } from "./menu-items";
import { useJenkinsCI } from "./use-jenkins-ci";

/** The CI columns, a stopped build named as Jenkins does: aborted; a click on a commit's counts opens its builds. */
export const JENKINS_GRAPH_COLUMNS = ciGraphColumns("aborted", JENKINS_ID);

export const jenkinsModule = providerModule({
  definition: jenkinsProvider,
  start: ({ state, actions, settings, suspended, onOpenJobLog, adapters }) => {
    const jenkins = useJenkinsCI({ state, actions, config: settings, suspended, adapters });
    const detailSource: JenkinsDetailSource = {
      getCommitData: jenkins.getCommitData,
      fetchJobsForRun: jenkins.fetchJobsForRun,
      fetchCommitData: jenkins.fetchCommitDataForSHA,
      get status() {
        return state.providerStatusFor(jenkinsProvider.id);
      },
      // For a copy: one that outlives its repository or settings is not copied with an empty log.
      readConsole: (run, signal) => jenkins.fetchRunLog(run, signal, true),
      readFailedStep: jenkins.fetchFailedStep,
      readArtifacts: jenkins.fetchArtifacts,
      onOpenBuild: (run: JenkinsRun, pipeline: JenkinsJob, entry: number) =>
        onOpenJobLog(jenkinsBuildLogTarget(jenkins, run, pipeline, entry)),
      onOpenTestFailure: (run: JenkinsRun, failed: JenkinsFailedTest[], index: number) =>
        onOpenJobLog(jenkinsTestFailureTarget(run, failed, index)),
    };
    return {
      instance: jenkins,
      getCommitData: jenkins.getCommitData,
      invalidate: jenkins.invalidate,
      refresh: jenkins.refresh,
      heldEvents: app => jenkinsEvents(app, jenkins.heldEntries()),
      detailSource,
      graphColumns: ciGraphColumns("aborted", JENKINS_ID, sha => jenkins.getCommitData(sha) !== null),
    };
  },
  colors: theme => ({ bg: theme.jenkinsBg, fg: theme.jenkinsFg }),
  setup: JENKINS_SETUP,
  lookups: {
    "New job": ({ adapters, settings, repo, others, keep }) => jenkinsJobLookup(adapters, settings, repo, others, keep),
  },
  menuItems: menu => buildJenkinsProviderItems(menu.settings, undefined, menu.update, menu.lastRefresh, menu.tokens),
  detailEntries: { [jenkinsProvider.id]: jenkinsDetail },
  help: JENKINS_HELP,
  legend: JENKINS_LEGEND,
  // How a build ended; a cancelled one is `aborted` in Jenkins.
  eventMark: event => event.status && runMark(event.status, "aborted"),
});
