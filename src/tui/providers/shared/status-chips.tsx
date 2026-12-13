import type { MouseEvent } from "@opentui/core";
import { createMemo, createSignal, For } from "solid-js";
import type { GraphStatusCounts } from "../../../core/provider-model";
import { useHoverTip } from "../../components/hover-tip";
import { UNCOMMITTED_PLACEHOLDER } from "../../constants";
import type { Theme } from "../../context/theme";
import { useOpensHint } from "../../hooks/use-opens-hint";
import { useT } from "../../hooks/use-t";
import { hoverFill } from "../../utils/hover-fill";
import { statusColor } from "../../utils/status-color";
import { truncateCells } from "../../utils/terminal-text";
import type { OverviewPart } from "../module";
import { type ChipKind, type ChipWords, chipsWidth, countEntries, countText, statusCountTexts } from "../status-counts";

/** One coloured count block in a provider graph column, rendered as ` text `. */
export interface StatusChip {
  text: string;
  fg: string;
  bg: string;
  /** What it counts, in words, for its column's tooltip (`2 failed`). */
  tip?: string;
  /** More about it, below its badge in its own tooltip (Sonar's: a rating, its count and how it moved). */
  detail?: string;
  /**
   * How much it matters beside the others (a failure more than a pass, a 0 least): where they don't all fit, the
   * least go into the `+N` first. The same for each, the last first.
   */
  weight?: number;
}

/** How much each status count matters: a failure most, a pass least. */
const KIND_WEIGHT: Readonly<Record<ChipKind, number>> = { fail: 4, running: 3, neutral: 2, pass: 1 };

/** Status-count chips for CI runs and runtime resources, in the shared status colours, each saying what it counts. */
export function statusCountChips(theme: Theme, counts: GraphStatusCounts | undefined, words: ChipWords): StatusChip[] {
  return countEntries(counts).map(({ kind, count }) => ({
    text: countText(kind, count),
    fg: kind === "neutral" ? theme.foreground : theme.background,
    bg: kind === "neutral" ? theme.backgroundElementActive : statusColor(theme, kind),
    tip: `${count} ${words[kind]}`,
    weight: KIND_WEIGHT[kind],
  }));
}

/** The marks before a status count (`✗`, `●`, `○`, `✓`). */
const STATUS_MARKS: ReadonlySet<string> = new Set(
  statusCountTexts({ failCount: 1, runningCount: 1, unknownCount: 1, passCount: 1 }).map(text => text.charAt(0)),
);

/**
 * Chips as marks in a node's tooltip (the providers' `overview`): each in its colours, saying what it counts in words.
 * A status count keeps its mark before them (`✗ 2 failed`), so it reads without its colour too.
 */
export const overviewMarks = (chips: readonly StatusChip[]): OverviewPart[] =>
  chips.map(chip => {
    const mark = STATUS_MARKS.has(chip.text.charAt(0)) ? `${chip.text.charAt(0)} ` : "";
    return { name: `${mark}${chip.tip ?? chip.text}`, color: chip.bg, fg: chip.fg };
  });

/** A tab to open, as a hint takes it. */
const tabOf = (opens: (() => string | undefined) | undefined) => {
  const tab = opens?.();
  return tab ? { tab } : undefined;
};

/**
 * A provider graph column of count chips. Dimmed rows (search, path, ancestry) mute the chips like the Git columns. On
 * the selected row they stay as they are: its highlight marks it, as it does the branch badges'. No chips shows the
 * placeholder. Under the mouse a chip's tooltip says what it counts, in words, as a chip in its color. Where they don't
 * all fit, the least weighty go into a muted `+N`, whose tooltip shows them, as the branch badges' does.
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
  // Every chip when they fit. Otherwise those that matter most, in their order, and a muted `+N` holding the rest,
  // as the branch badges': each chip keeps its padding, and a tight column never drops a count without saying so.
  const layout = createMemo(() => {
    const available = props.width - (props.paddingRight ?? 0);
    const chips = props.chips;
    const fits = (texts: readonly string[]) => chipsWidth(texts) <= available;
    if (fits(chips.map(chip => chip.text))) return { shown: chips, hidden: [] as StatusChip[] };
    // The least weighty first, the last of equals first.
    const order = chips
      .map((chip, index) => ({ index, weight: chip.weight ?? 1 }))
      .sort((a, b) => a.weight - b.weight || b.index - a.index);
    const hidden = new Set<number>();
    for (const { index } of order) {
      hidden.add(index);
      const kept = chips.filter((_, at) => !hidden.has(at)).map(chip => chip.text);
      if (fits([...kept, `+${hidden.size}`])) break;
    }
    return {
      shown: chips.filter((_, at) => !hidden.has(at)),
      hidden: chips.filter((_, at) => hidden.has(at)),
    };
  });
  /** The `+N` is under the mouse: lighter, as a chip. */
  const MORE = -1;
  return (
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
          <For each={layout().shown}>
            {(chip, index) => {
              const fg = () => (props.dimmed ? t().foregroundMuted : chip.fg);
              const bg = () =>
                props.dimmed ? t().backgroundElementActive : hot(index()) ? hoverFill(chip.bg, t()) : chip.bg;
              return (
                <box flexShrink={0} height={1} backgroundColor={bg()} {...tipOn(index(), () => [chip])}>
                  <text flexShrink={0} wrapMode="none" fg={fg()} bg={bg()}>
                    {` ${chip.text} `}
                  </text>
                </box>
              );
            }}
          </For>
          {layout().hidden.length > 0
            ? (() => {
                // Muted, lighter under the mouse whether or not a click opens anything: its tooltip shows the chips.
                const bg = () =>
                  hovered() === MORE && !props.dimmed
                    ? hoverFill(t().backgroundElementActive, t())
                    : t().backgroundElementActive;
                return (
                  <box flexShrink={0} height={1} backgroundColor={bg()} {...tipOn(MORE, () => layout().hidden)}>
                    <text flexShrink={0} wrapMode="none" fg={t().foregroundMuted} bg={bg()}>
                      {` +${layout().hidden.length} `}
                    </text>
                  </box>
                );
              })()
            : null}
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

/** Shared two-column header component replacing Author / Date in provider graph views. */
export function twoColumnHeaders(firstLabel: string, secondLabel: string, paddingRight = 2) {
  return (props: Readonly<{ first: number; second: number; color: string }>) => (
    <>
      <box flexShrink={0} width={props.first} paddingRight={paddingRight}>
        <text wrapMode="none" fg={props.color}>
          <strong>{truncateCells(firstLabel, props.first - paddingRight)}</strong>
        </text>
      </box>
      <box flexShrink={0} width={props.second}>
        <text wrapMode="none" fg={props.color}>
          <strong>{truncateCells(secondLabel, props.second)}</strong>
        </text>
      </box>
    </>
  );
}
