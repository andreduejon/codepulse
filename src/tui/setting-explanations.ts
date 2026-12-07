/**
 * What each repository setting does, at most two short lines: the guided setup's banner and the Menu's tooltip show the
 * same text, so the two can't say different things.
 */
export const SETTING_EXPLANATIONS = {
  origin: "The remote that Fetch remote and Fast-forward use.",
  path: "The folder this repository is read from. Its settings are kept by this path.",
  group: "Repositories of one group show side by side above the graph. shift ←/→ switches.",
  appName: "Shown for this repository in place of its folder's name.",
  colorTheme: "The colours codepulse draws this repository in.",
  startView: "The view this repository opens in.",
  startViewGitOnly: "The view this repository opens in. Only Git until a provider is turned on.",
  pageSize: "Commits read at a time. More are read as you scroll.",
  showAllBranches: "Every branch in the graph, or only the one checked out.",
  autoRefresh: "How often the graph reads this repository again. It asks no server.",
  autoFetch: "How often new commits are fetched from the remote.",
  autoFastForward: "After each fetch, fast-forwards branches that are only behind, as ctrl+f does.",
  tooltips: "A badge's or a cut value's whole text under the mouse.",
  tooltipDelay: "How long the mouse rests before a tooltip opens.",
} as const;

/** Start in's text: with Git the only view on, it says why there is nothing else to pick. */
export const startViewExplanation = (viewCount: number): string =>
  viewCount > 1 ? SETTING_EXPLANATIONS.startView : SETTING_EXPLANATIONS.startViewGitOnly;
