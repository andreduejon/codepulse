/**
 * What each repository setting does, at most two short lines: the guided setup's banner and the Menu's tooltip show the
 * same text, so the two can't say different things.
 */
export const SETTING_EXPLANATIONS = {
  origin: "The remote this repository fetches from. It comes from Git and can't be changed here.",
  path: "The repository's folder. If you move the folder, its settings stay behind.",
  group: "Repositories in one group show side by side below the graph. Click one or press shift ←/→ to switch.",
  appName: "Shown in place of this repository's folder name.",
  colorTheme: "The colours of this repository. Your own themes go in themes.json, next to the settings file.",
  startView: "The view this repository opens in: Git, or a view turned on.",
  pageSize: "Commits read at a time. More are read as you scroll.",
  showAllBranches: "Every branch in the graph, or only the current one.",
  tallCommitBlocks: "A commit that starts several branches draws its block on each of their rows.",
  autoRefresh: "How often the graph reads this repository again. Nothing is fetched from the remote.",
  autoFetch: "How often new commits are fetched from the remote.",
  autoFastForward: "After each fetch, updates local branches that are behind and have no new local commits.",
  tooltips: "Shows details when the mouse is over a badge or a cut value.",
  tooltipDelay: "How long the mouse rests on something before its tooltip opens.",
  dashboard: "Shows the newest builds, deployments, scans and analyses of every provider turned on, in one view.",
  dashboardWindow: "How far back the Dashboard goes.",
} as const;

/** A provider's Enabled, first on its step of the guided setup: what it brings (`shows`: its workflow runs, its builds). */
export const providerExplanation = (name: string, shows: string): string =>
  `Shows ${name} ${shows} next to each commit, in the ${name} view and commit details.`;
