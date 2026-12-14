/** GitHub Actions as a provider module. */

import { githubProvider } from "../../../core/github/definition";
import { githubEvents, githubPullEventKind, githubPullEvents } from "../../../core/github/events";
import { GITHUB_ID, GITHUB_PULLS_TAB } from "../../../core/github/id";
import type { GitHubJob, GitHubWorkflowRun } from "../../../core/github/types";
import { runMark } from "../../components/detail-legend";
import { providerModule } from "../module";
import { ciGraphColumns } from "../shared/ci-columns";
import { type GitHubDetailSource, githubDetail, githubPullsDetail } from "./detail-entry";
import { GITHUB_HELP } from "./help";
import { GITHUB_LEGEND, PULLS_LEGEND, pullMark, pullWord } from "./legend";
import { githubJobLogTarget } from "./log-target";
import { buildGitHubProviderItems, GITHUB_SETUP } from "./menu-items";
import { pullRequestRefs } from "./pull-refs";
import { useGitHubCI } from "./use-github-ci";

export const githubModule = providerModule({
  definition: githubProvider,
  start: ({ state, actions, settings, suspended, onOpenJobLog, adapters }) => {
    const github = useGitHubCI({ state, actions, config: settings, suspended, adapters });
    const detailSource: GitHubDetailSource = {
      getCommitData: github.getCommitData,
      fetchJobsForRun: github.fetchJobsForRun,
      fetchCommitData: github.fetchCommitDataForSHA,
      get status() {
        return state.providerStatusFor(githubProvider.id);
      },
      // For a copy: one that outlives its repository or settings is not copied with empty logs.
      readJobLog: (jobId, run, signal) => github.fetchJobLogForJob(jobId, run, signal, true),
      readRunArtifacts: github.fetchRunArtifacts,
      onOpenJobLog: (job: GitHubJob, run: GitHubWorkflowRun, jobs?: GitHubJob[], search?: string) =>
        onOpenJobLog(githubJobLogTarget(github, job, run, jobs ?? [job], search)),
      pullRequestsAt: github.pullRequestsAt,
      closedPullRequestsAt: github.closedPullRequestsAt,
    };
    return {
      instance: github,
      getCommitData: github.getCommitData,
      invalidate: github.invalidate,
      refresh: github.refresh,
      // Its runs, and its pull requests opened, merged or closed (held only: the Dashboard's window drops them).
      heldEvents: app => [
        ...githubEvents(app, github.heldEntries()),
        ...githubPullEvents(app, github.heldPullRequests()),
      ],
      detailSource,
      // The CI columns, and after a commit's refs a chip per pull request whose branch points at it.
      // Its runs' counts open the runs tab (beside Pull requests).
      graphColumns: {
        ...ciGraphColumns("cancelled", GITHUB_ID, sha => github.getCommitData(sha) !== null),
        refs: sha => pullRequestRefs(github.pullRequestsAt(sha), github.closedPullRequestsAt(sha)),
      },
    };
  },
  colors: theme => ({ bg: theme.githubActionsBg, fg: theme.githubActionsFg }),
  setup: GITHUB_SETUP,
  menuItems: menu =>
    buildGitHubProviderItems(
      menu.settings,
      menu.state.remoteUrl(),
      menu.tokens,
      undefined,
      menu.update,
      menu.lastRefresh,
    ),
  detailEntries: { [githubProvider.id]: githubDetail, [GITHUB_PULLS_TAB]: githubPullsDetail },
  help: GITHUB_HELP,
  legend: [...GITHUB_LEGEND, ...PULLS_LEGEND.slice(0, 2)],
  // A pull request opened: ◀, muted for a draft (its status `skipped`). Merged and closed, and every run: how it ended.
  eventMark: event => {
    const status = event.status;
    const kind = githubPullEventKind(event);
    if (kind === "opened") {
      const draft = status === "skipped";
      return { ...pullMark("open", draft), word: pullWord("open", draft) };
    }
    if (kind) return { ...pullMark(kind), word: pullWord(kind) };
    return status && runMark(status, "cancelled");
  },
});
