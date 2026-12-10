/**
 * A graph column's status counts as text (`✗2 ●1`), without colours: the chips draw them, and the column widths
 * measure them before any is drawn.
 */
import type { GraphStatusCounts } from "../../core/provider-model";

export type ChipKind = "fail" | "running" | "neutral" | "pass";

/** What each status count means, in words, as the provider's legend names it (`failed`, or `failing` for resources). */
export type ChipWords = Readonly<Record<ChipKind, string>>;

/** Non-zero counts in display order: fail, running, neutral (cancelled, skipped, unknown), pass. */
export function countEntries(counts: GraphStatusCounts | undefined): { kind: ChipKind; count: number }[] {
  if (!counts) return [];
  return [
    { kind: "fail" as const, count: counts.failCount },
    { kind: "running" as const, count: counts.runningCount },
    { kind: "neutral" as const, count: counts.unknownCount },
    { kind: "pass" as const, count: counts.passCount },
  ].filter(entry => entry.count > 0);
}

/** Whether any status is counted: chips to draw, not the placeholder. */
export function hasStatusCounts(counts: GraphStatusCounts | undefined): boolean {
  return countEntries(counts).length > 0;
}

/** Each count's mark before it, as the trees mark a run (`✗2`): what it counts shows without its colour too. */
const KIND_MARK: Readonly<Record<ChipKind, string>> = { fail: "✗", running: "●", neutral: "○", pass: "✓" };
export const countText = (kind: ChipKind, count: number) => `${KIND_MARK[kind]}${count}`;

/** Columns the chips take: ` text ` each, one column between chips. */
export function chipsWidth(texts: readonly string[]): number {
  return texts.reduce((sum, text) => sum + text.length + 2, 0) + Math.max(0, texts.length - 1);
}

/** The texts of the chips `statusCountChips` would draw for these counts, for a column's width. */
export const statusCountTexts = (counts: GraphStatusCounts | undefined): string[] =>
  countEntries(counts).map(entry => countText(entry.kind, entry.count));

/** Width of the chips `statusCountChips` would draw for these counts. */
export function statusCountChipsWidth(counts: GraphStatusCounts | undefined): number {
  return chipsWidth(statusCountTexts(counts));
}
