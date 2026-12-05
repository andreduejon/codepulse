import type { MouseEvent } from "@opentui/core";
import { createMemo, createSignal, For } from "solid-js";
import type { GraphStatusCounts } from "../../../core/provider-model";
import { useHoverTip } from "../../components/hover-tip";
import { UNCOMMITTED_PLACEHOLDER } from "../../constants";
import type { Theme } from "../../context/theme";
import { useOpensHint } from "../../hooks/use-opens-hint";
import { useT } from "../../hooks/use-t";
import { hoverFill } from "../../utils/hover-fill";
import { statusColor } from "./status";

/** One coloured count block in a provider graph column, rendered as ` text `. */
export interface StatusChip {
  text: string;
  fg: string;
  bg: string;
  /** What it counts, in words, for its column's tooltip (`2 failed`). */
  tip?: string;
  /** More about it, below its badge in its own tooltip (Sonar's: a rating, its count and how it moved). */
  detail?: string;
}

export type ChipKind = "fail" | "running" | "neutral" | "pass";

/** What each status count means, in words, as the provider's legend names it (`failed`, or `failing` for resources). */
export type ChipWords = Readonly<Record<ChipKind, string>>;

/** Non-zero counts in display order: fail, running, neutral (cancelled, skipped, unknown), pass. */
function countEntries(counts: GraphStatusCounts | undefined): { kind: ChipKind; count: number }[] {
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

/** Status-count chips for CI runs and runtime resources, in the shared status colours, each saying what it counts. */
export function statusCountChips(theme: Theme, counts: GraphStatusCounts | undefined, words: ChipWords): StatusChip[] {
  return countEntries(counts).map(({ kind, count }) => ({
    text: String(count),
    fg: kind === "neutral" ? theme.foreground : theme.background,
    bg: kind === "neutral" ? theme.backgroundElementActive : statusColor(theme, kind),
    tip: `${count} ${words[kind]}`,
  }));
}

/** A tab to open, as a hint takes it. */
const tabOf = (opens: (() => string | undefined) | undefined) => {
  const tab = opens?.();
  return tab ? { tab } : undefined;
};

/** Columns the chips take: ` text ` each, one column between chips. */
export function chipsWidth(texts: readonly string[]): number {
  return texts.reduce((sum, text) => sum + text.length + 2, 0) + Math.max(0, texts.length - 1);
}

/** Width of the chips `statusCountChips` would draw for these counts (theme-independent). */
export function statusCountChipsWidth(counts: GraphStatusCounts | undefined): number {
  return chipsWidth(countEntries(counts).map(entry => String(entry.count)));
}

/**
 * A provider graph column of count chips. Dimmed rows (search, path, ancestry) mute the chips like the Git columns. On
 * the selected row they stay as they are: its highlight marks it, as it does the branch badges'. No chips shows the
 * placeholder. Under the mouse a chip's tooltip says what it counts, in words, as a chip in its color; the `…` of chips
 * that didn't fit lists them, as a `+N` does.
 */
export function StatusChips(
  props: Readonly<{
    chips: StatusChip[];
    width: number;
    paddingRight?: number;
    dimmed: boolean;
    placeholder?: string;
    /**
     * The tab a click on them opens (the columns' `opens`): under the mouse they show it, 20% lighter, as a badge does,
     * and their tooltip names it.
     */
    opens?: () => string | undefined;
  }>,
) {
  const t = useT();
  const hoverTip = useHoverTip();
  /** The chip under the mouse (its place), or none. */
  const [hovered, setHovered] = createSignal<number | null>(null);
  /** This chip is under the mouse, and a click on it opens something: it shows that, lighter. */
  const hot = (index: number) => hovered() === index && !!props.opens?.();
  const hintOf = useOpensHint();
  /** These chips again, each saying what it counts (one with its detail below it), and what a click opens. */
  const chipsTip = (chips: readonly StatusChip[]) => {
    const hint = hintOf(tabOf(props.opens));
    // Chips with a detail line (Sonar's) say it below each, also under a `…` that holds several.
    if (chips.some(chip => chip.detail))
      return {
        titled: chips.map(chip => ({
          line: [{ name: chip.tip ?? chip.text, color: chip.bg, fg: chip.fg }],
          ...(chip.detail ? { title: chip.detail } : {}),
        })),
        hint,
      };
    return chips.some(chip => chip.tip)
      ? { badges: chips.map(chip => ({ name: chip.tip ?? chip.text, color: chip.bg, fg: chip.fg })), hint }
      : null;
  };
  /** A chip's (or the `…`'s) own tooltip under the mouse, and only that chip lighter. */
  const tipOn = (index: number, chips: () => readonly StatusChip[]) => ({
    onMouseOver: (event: MouseEvent) => {
      setHovered(index);
      hoverTip(event.target, chipsTip(chips()));
    },
    onMouseOut: () => {
      setHovered(null);
      hoverTip(null);
    },
  });
  // Full chips (` 12 `) when they fit; otherwise compact (`12`); otherwise as many as fit and a muted `…`, so a
  // tight column never drops a count without saying so.
  const layout = createMemo(() => {
    const available = props.width - (props.paddingRight ?? 0);
    const texts = props.chips.map(chip => chip.text);
    const total = (padding: number) =>
      texts.reduce((sum, text) => sum + text.length + padding, 0) + Math.max(0, texts.length - 1);
    if (total(2) <= available) return { padded: true, count: texts.length };
    if (total(0) <= available) return { padded: false, count: texts.length };
    let used = 2; // " …"
    let count = 0;
    for (const text of texts) {
      const next = text.length + (count > 0 ? 1 : 0);
      if (used + next > available) break;
      used += next;
      count++;
    }
    return { padded: false, count };
  });
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: hover only opens a tooltip.
    // biome-ignore lint/a11y/useKeyWithMouseEvents: the keyboard reaches the same in the details.
    <box
      flexShrink={0}
      width={props.width}
      paddingRight={props.paddingRight ?? 0}
      overflow="hidden"
      flexDirection="row"
      gap={1}
      onMouseOut={() => {
        setHovered(null);
        hoverTip(null);
      }}
    >
      {props.chips.length === 0 ? (
        <text fg={t().foregroundMuted} wrapMode="none">
          {props.placeholder ?? UNCOMMITTED_PLACEHOLDER}
        </text>
      ) : (
        <>
          <For each={props.chips.slice(0, layout().count)}>
            {(chip, index) => {
              const fg = () => (props.dimmed ? t().foregroundMuted : chip.fg);
              const bg = () =>
                props.dimmed ? t().backgroundElementActive : hot(index()) ? hoverFill(chip.bg, t()) : chip.bg;
              const label = () => (layout().padded ? ` ${chip.text} ` : chip.text);
              return (
                <box flexShrink={0} height={1} backgroundColor={bg()} {...tipOn(index(), () => [chip])}>
                  <text flexShrink={0} wrapMode="none" fg={fg()} bg={bg()}>
                    {label()}
                  </text>
                </box>
              );
            }}
          </For>
          {layout().count < props.chips.length ? (
            <text
              flexShrink={0}
              wrapMode="none"
              fg={t().foregroundMuted}
              {...tipOn(-1, () => props.chips.slice(layout().count))}
            >
              …
            </text>
          ) : null}
        </>
      )}
    </box>
  );
}

/** Text colour for provider text columns (dates, scan times), matching the Git author/date columns. */
export function providerTextColor(theme: Theme, active: boolean, dimmed: boolean): string {
  if (dimmed) return theme.foregroundMuted;
  return active ? theme.accent : theme.foregroundMuted;
}
