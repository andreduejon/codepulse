/** GitHub Actions's marks, explained below its detail tabs and beside its events on the Dashboard. */
import type { GitHubPullRequest } from "../../../core/github/types";
import { type LegendItem, runLegend } from "../../components/detail-legend";
import type { Theme } from "../../context/theme";
import { statusColor } from "../../utils/status-color";
import { statusIcon } from "../../utils/status-icon";

export const GITHUB_LEGEND: LegendItem[] = runLegend("cancelled");

/**
 * The Actions tab's: a run's marks, `?` for a run GitHub ended in a way codepulse doesn't know (`action_required`,
 * `stale`), and `!` before a job's warning (an annotation GitHub gave as a warning).
 */
export const ACTIONS_TAB_LEGEND: LegendItem[] = [
  ...GITHUB_LEGEND,
  [[[statusIcon("unknown"), theme => statusColor(theme, "unknown")]], "unknown"],
  [[["!", theme => theme.warning]], "warning"],
];

type Mark = { icon: string; color: (theme: Theme) => string };

/**
 * A pull request's mark: ◀ open (into its target, like the graph's merge preview) in GitHub's colour, muted for a draft;
 * ✓ merged, ○ closed without merging, as a run that passed or was cancelled.
 */
export function pullMark(state: GitHubPullRequest["state"], draft = false): Mark {
  if (state === "merged") return { icon: statusIcon("pass"), color: theme => statusColor(theme, "pass") };
  if (state === "closed") return { icon: statusIcon("cancelled"), color: theme => statusColor(theme, "cancelled") };
  return { icon: "◀", color: theme => (draft ? theme.foregroundMuted : theme.githubActionsBg) };
}

/** A pull request's state in words, as the legend and its mark's tooltip say it. */
export const pullWord = (state: GitHubPullRequest["state"], draft = false): string =>
  state === "open" && draft ? "draft" : state;

const item = (state: GitHubPullRequest["state"], draft = false): LegendItem => {
  const mark = pullMark(state, draft);
  return [[[mark.icon, mark.color]], pullWord(state, draft)];
};

/** The Pull requests tab's marks, below it. */
export const PULLS_LEGEND: LegendItem[] = [item("open"), item("open", true), item("merged"), item("closed")];
