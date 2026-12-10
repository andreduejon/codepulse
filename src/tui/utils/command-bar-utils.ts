import { isUncommittedHash } from "../../core/git/types";
import type { CommandBarMode } from "../app/ui-state";

export function filterBadgeLabel(label: string, term: string | null): string {
  return ` ${label}${term ? ` · ${term.length > 10 ? `${term.slice(0, 9)}…` : term}` : ""} `;
}

export function commandBarPlaceholder(mode: CommandBarMode, dashboard = false): string {
  switch (mode) {
    case "command":
      return "Enter command…";
    case "search":
      return dashboard ? "Filter events…" : "Search commits…";
    case "path":
      return "Enter path…";
    default:
      return "";
  }
}

/**
 * Derive the commit count display text.
 *
 * - When a highlight is active: "matchCount / totalCount"
 * - Otherwise: "totalCount"
 */
export function realCommitCount(rows: readonly { commit: { hash: string } }[]): number {
  return rows.filter(row => !isUncommittedHash(row.commit.hash)).length;
}

export function commitCountText(highlightSet: Set<string> | null, totalRows: number): string {
  return highlightSet !== null ? `${highlightSet.size} / ${totalRows}` : `${totalRows}`;
}
