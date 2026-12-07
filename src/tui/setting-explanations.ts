/**
 * What each repository setting does, at most two short lines: the guided setup's banner and the Menu's tooltip show the
 * same text, so the two can't say different things.
 */
export const SETTING_EXPLANATIONS = {
  origin: "The configured remote of this repository, used for fetching and fast-forwarding.",
  path: "The folder this repository is read from. Its settings don't follow it if it moves.",
  group: "Repositories of one group show side by side below the graph. A click or shift ←/→ switches.",
  appName: "Shown for this repository in place of the name of the folder.",
  colorTheme: "The colours codepulse draws this repository in, each shown as you reach it. Your own go in themes.json.",
  startView: "The view this repository opens in: Git, or a view turned on.",
  pageSize: "Commits read at a time. More are read as you scroll.",
  showAllBranches: "Every branch in the graph, or only the current one.",
  autoRefresh: "How often the graph reads this repository again. No requests are made to a remote server.",
  autoFetch: "How often new commits are fetched from the remote.",
  autoFastForward: "After each fetch, fast-forwards branches that are only behind.",
  tooltips: "More about a badge or a cut value, in a tooltip under the mouse.",
  tooltipDelay: "How long the mouse rests on something before its tooltip opens.",
  dashboard: "The newest builds, deployments and scans of every provider turned on, in one view.",
} as const;

/** A provider's switch in the guided setup's Providers step. */
export const providerExplanation = (name: string): string =>
  `Shows ${name} in its own view and in the details. Its step follows, to sign in.`;
