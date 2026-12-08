/**
 * What each repository setting does, at most two short lines: the guided setup's banner and the Menu's tooltip show the
 * same text, so the two can't say different things.
 */
export const SETTING_EXPLANATIONS = {
  origin: "This repository's remote, used for fetching and fast-forwarding. Read from Git, not set here.",
  path: "The folder this repository is read from. Its settings don't follow it if it moves.",
  group: "Repositories in one group show side by side below the graph. A click or shift ←/→ moves between them.",
  appName: "Shown for this repository in place of its folder's name.",
  colorTheme: "The colours this repository is drawn in. Your own themes go in themes.json, beside the settings file.",
  startView: "The view this repository opens in: Git, or a view turned on.",
  pageSize: "Commits read at a time. More are read as you scroll.",
  showAllBranches: "Every branch in the graph, or only the current one.",
  autoRefresh: "How often the graph reads this repository again. No requests are made to a remote server.",
  autoFetch: "How often new commits are fetched from the remote.",
  autoFastForward: "After each fetch, fast-forwards branches that are only behind.",
  tooltips: "More about a badge or a cut value, in a tooltip under the mouse.",
  tooltipDelay: "How long the mouse rests on something before its tooltip opens.",
  dashboard: "The newest builds, deployments, scans and analyses of every provider turned on, in one view.",
  dashboardWindow: "How far back the Dashboard shows builds, deployments, scans and analyses.",
} as const;

/** A provider's Enabled, first on its step of the guided setup: what it brings (`shows`: its workflow runs, its builds). */
export const providerExplanation = (name: string, shows: string): string =>
  `${name}'s ${shows} beside each commit, in its own view and in the commit's details.`;
