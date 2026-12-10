/**
 * Busy text: one vocabulary for the whole app. `fetching` is network work (Git remote, GitHub, Jenkins, OpenShift),
 * `reading` is local Git, `scanning` is Snyk. Standalone text ends in `…`; text next to a spinner has none
 * (`Git fetching`, `reading blame`). The app writes `…` everywhere (busy text, placeholders, truncation), never `...`.
 */
export const BUSY = {
  /** Network work of more than one kind (a copied run's logs and artifacts). */
  fetching: "fetching…",
  fetchingRuns: "fetching runs…",
  fetchingBuilds: "fetching builds…",
  fetchingResources: "fetching resources…",
  fetchingJobs: "fetching jobs…",
  fetchingStages: "fetching stages…",
  fetchingLog: "fetching log…",
  fetchingObject: "fetching object…",
  fetchingCommits: "fetching its commits…",
  fetchingEvents: "fetching events…",
  fetchingAnalyses: "fetching analyses…",
  fetchingIssues: "fetching issues…",
  readingFiles: "reading files…",
  readingDiff: "reading diff…",
  readingFile: "reading file…",
  /** Shown next to the diff dialog's spinner, so no ellipsis. */
  readingBlame: "reading blame",
  scanning: "scanning…",
  /** A Snyk scan read from the cache for its tab: the graph held only its counts. */
  readingScan: "reading scan…",
} as const;
