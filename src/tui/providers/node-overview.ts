/**
 * The tooltip of a commit's node in the graph: what every enabled provider has for the commit, a line each in Tab
 * order, in every view (the open view's provider too, so it reads the same wherever it opens).
 */
import type { GraphBadge } from "../../core/provider-model";
import type { Theme } from "../context/theme";
import { cellWidth } from "../utils/terminal-text";
import { uiName } from "../utils/ui-name";
import { badgeOf } from "./graph-columns-context";
import type { OverviewPart, ProviderGraphColumns } from "./module";

/** A provider as the overview reads it: its name, its columns and its badges. */
export interface OverviewSource {
  name: string;
  columns: ProviderGraphColumns;
  badges: ReadonlyMap<string, GraphBadge>;
}

/** A part's width as the tooltip draws it: a badge's name with a space on each side inside its colour. */
const partWidth = (part: OverviewPart) => ("text" in part ? cellWidth(part.text) : cellWidth(part.name) + 2);
/** Parts side by side, one column between two. */
const runWidth = (parts: readonly OverviewPart[]) =>
  parts.reduce((sum, part) => sum + partWidth(part), Math.max(0, parts.length - 1));

/**
 * Each provider's line as a table without lines: its name, then its badges, then its words (`2h ago`), each part
 * starting in the same column on every line. Words alone (`no runs`) take the badges' column, after the space a badge
 * has inside its colour.
 */
export function nodeOverview(
  sources: readonly OverviewSource[],
  sha: string,
  theme: Theme,
): { line: readonly OverviewPart[] }[] {
  const rows = sources.map(source => {
    const parts = source.columns.overview(sha, badgeOf(source.badges, sha), theme);
    return {
      name: source.name,
      badges: parts.filter(part => !("text" in part)),
      words: parts.filter((part): part is { text: string; color?: string } => "text" in part),
    };
  });
  const nameWidth = Math.max(0, ...rows.map(row => cellWidth(row.name)));
  const badgesWidth = Math.max(0, ...rows.map(row => runWidth(row.badges)));
  return rows.map(row => {
    // Before the first word: what the badges leave of their column, or the space a badge has before its name.
    const pad = row.badges.length > 0 ? badgesWidth - runWidth(row.badges) : 1;
    const [first, ...rest] = row.words;
    const words = first ? [{ ...first, text: " ".repeat(pad) + first.text }, ...rest] : [];
    return { line: [{ text: row.name + " ".repeat(nameWidth - cellWidth(row.name)) }, ...row.badges, ...words] };
  });
}

/**
 * What a click on the node does, below its tooltip, the mode named as the command bar names it (in the accent,
 * underlined, as a tab a click opens): ancestry mode on, off on the commit it runs through, or moved to this one.
 */
export function nodeClickHint(anchor: string | null, hash: string): string {
  const mode = `${uiName("ancestry")} mode`;
  if (anchor === null) return `click to enable ${mode}`;
  return anchor === hash ? `click to disable ${mode}` : `click to move ${mode} here`;
}
