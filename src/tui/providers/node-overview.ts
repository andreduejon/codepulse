/**
 * The tooltip of a commit's node in the graph: what every enabled provider has for the commit, a line each in Tab
 * order, in every view (the open view's provider too, so it reads the same wherever it opens).
 */
import type { HighlightMode } from "../../core/app-state";
import type { GraphBadge, ProviderRegistration } from "../../core/provider-model";
import type { ProviderStatus } from "../../core/provider-status";
import type { Theme } from "../context/theme";
import { cellWidth } from "../utils/terminal-text";
import { uiName } from "../utils/ui-name";
import { badgeOf } from "./graph-columns-context";
import type { OverviewPart, ProviderGraphColumns } from "./module";

/** A provider as the overview reads it: its name, its columns, its badges and its status. */
export interface OverviewSource {
  name: string;
  columns: ProviderGraphColumns;
  badges: ReadonlyMap<string, GraphBadge>;
  status?: ProviderStatus;
}

/**
 * What a provider is doing, as the footer knows it in every view: its own status once its tab has shown it, else
 * unavailable (no token, no matching remote) or busy in the background (`fetching`, its activity).
 */
export function overviewStatus(
  own: ProviderStatus,
  provider: Pick<ProviderRegistration, "isAvailable" | "activity"> | undefined,
): ProviderStatus {
  if (own.kind !== "idle") return own;
  if (provider && !provider.isAvailable()) return { kind: "unavailable", message: "" };
  return provider?.activity?.() ? { kind: "loading" } : own;
}

/**
 * What a provider that has nothing for the commit is doing instead, when that isn't "nothing there": still fetching,
 * failed, or unavailable (no token, no tool). Null: its own words (`no runs`) are true.
 */
function statusWords(status: ProviderStatus | undefined, theme: Theme): OverviewPart | null {
  switch (status?.kind) {
    case "loading":
      return { text: "fetching…" };
    case "error":
      return { text: "failed", color: theme.error };
    case "unavailable":
      return { text: "unavailable", color: theme.warning };
    default:
      return null;
  }
}

/** A part's width as the tooltip draws it: a badge's name with a space on each side inside its colour. */
const partWidth = (part: OverviewPart) => ("text" in part ? cellWidth(part.text) : cellWidth(part.name) + 2);
/** Parts side by side, one column between two. */
const runWidth = (parts: readonly OverviewPart[]) =>
  parts.reduce((sum, part) => sum + partWidth(part), Math.max(0, parts.length - 1));

/**
 * Each provider's line as a table without lines: its name, then its badges, then its words (`2h ago`), each part
 * starting in the same column on every line. Words alone (`no runs`) take the badges' column, from its left edge.
 */
export function nodeOverview(
  sources: readonly OverviewSource[],
  sha: string,
  theme: Theme,
): { line: readonly OverviewPart[] }[] {
  const rows = sources.map(source => {
    const badge = badgeOf(source.badges, sha);
    const said =
      source.columns.overviewStatus !== false || source.status?.kind === "unavailable" ? source.status : undefined;
    const status = badge ? null : statusWords(said, theme);
    const parts = status ? [status] : source.columns.overview(sha, badge, theme);
    // The badges' run ends at its last badge (words between two, OpenShift's `·`, stay in it); the words follow.
    const end = parts.findLastIndex(part => !("text" in part)) + 1;
    return {
      name: source.name,
      badges: parts.slice(0, end),
      words: parts.slice(end).filter((part): part is { text: string; color?: string } => "text" in part),
    };
  });
  const nameWidth = Math.max(0, ...rows.map(row => cellWidth(row.name)));
  const badgesWidth = Math.max(0, ...rows.map(row => runWidth(row.badges)));
  return rows.map(row => {
    // Before the first word: what the badges leave of their column. Words alone start where a badge's colour does.
    const pad = row.badges.length > 0 ? badgesWidth - runWidth(row.badges) : 0;
    const [first, ...rest] = row.words;
    const words = first ? [{ ...first, text: " ".repeat(pad) + first.text }, ...rest] : [];
    return { line: [{ text: row.name + " ".repeat(nameWidth - cellWidth(row.name)) }, ...row.badges, ...words] };
  });
}

/** The overview's widest line, as the tooltip draws it: one column between two parts. */
export const overviewWidth = (lines: readonly { line: readonly OverviewPart[] }[]): number =>
  Math.max(0, ...lines.map(entry => runWidth(entry.line)));

/** The overview's lines in the tooltip: an empty line between two providers. */
export const overviewHeight = (lines: readonly unknown[]): number => Math.max(0, lines.length * 2 - 1);

/**
 * What a click on the node does, below its tooltip, the mode named as the command bar names it (in the accent,
 * underlined, as a tab a click opens): ancestry mode on, off on the commit it runs through, or moved to this one. In
 * search or path mode a click only selects the row: no hint.
 */
export function nodeClickHint(anchor: string | null, hash: string, mode?: HighlightMode): string | undefined {
  if (mode === "search" || mode === "path") return undefined;
  const ancestry = `${uiName("ancestry")} mode`;
  if (anchor === null) return `click to enable ${ancestry}`;
  return anchor === hash ? `click to disable ${ancestry}` : `click to move ${ancestry} here`;
}
