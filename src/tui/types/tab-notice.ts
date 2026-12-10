/**
 * A notice pinned at the bottom of the details, under the tab content. The banner over the graph is for "can't
 * work" (errors, missing setup); a tab notice is for "works, but incomplete": provider warnings and per-commit
 * coverage gaps.
 */
export interface TabNotice {
  /** Identity for dismissal: a closed notice stays closed until its key changes. */
  key: string;
  /** Provider warnings clear the provider status when closed; scan notices are remembered by key. */
  fromStatus: boolean;
  kind: "warning" | "info";
  title: string;
  /** Muted lines under the headline. */
  detail: string[];
  /** Labelled lines (path, then reason) after the detail. */
  entries: { label: string; text?: string }[];
  /** Muted line after the entries, such as `+2 more`. */
  footer?: string;
}
