/**
 * The tooltip of a commit's node in the graph: what every enabled provider has for the commit, a line each in Tab
 * order, in every view (the open view's provider too, so it reads the same wherever it opens).
 */
import type { GraphBadge } from "../../core/provider-model";
import type { Theme } from "../context/theme";
import { cellWidth } from "../utils/terminal-text";
import { badgeOf } from "./graph-columns-context";
import type { OverviewPart, ProviderGraphColumns } from "./module";

/** A provider as the overview reads it: its name, its columns and its badges. */
export interface OverviewSource {
  name: string;
  columns: ProviderGraphColumns;
  badges: ReadonlyMap<string, GraphBadge>;
}

/** Each provider's line: its name, padded so the marks line up, then what its columns' `overview` says. */
export function nodeOverview(
  sources: readonly OverviewSource[],
  sha: string,
  theme: Theme,
): { line: readonly OverviewPart[] }[] {
  const nameWidth = Math.max(0, ...sources.map(source => cellWidth(source.name)));
  return sources.map(source => {
    const [first, ...rest] = source.columns.overview(sha, badgeOf(source.badges, sha), theme);
    // A mark draws a space inside its colour before its name: words alone start a column later to line up with it.
    const lead = first && "text" in first ? [{ text: ` ${first.text}` }] : first ? [first] : [];
    return { line: [{ text: source.name + " ".repeat(nameWidth - cellWidth(source.name)) }, ...lead, ...rest] };
  });
}

/** What a click on the node does, below its tooltip: ancestry mode through it, or off when it runs through it. */
export const nodeClickHint = (isAnchor: boolean) =>
  isAnchor ? "click to end ancestry mode" : "click for this commit's ancestry";
