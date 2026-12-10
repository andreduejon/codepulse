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

export interface StatusChip {
  text: string;
  fg: string;
  bg: string;
  tip?: string;
  detail?: string;
  weight?: number;
}

const KIND_WEIGHT: Readonly<Record<ChipKind, number>> = { fail: 4, running: 3, neutral: 2, pass: 1 };

export type ChipKind = "fail" | "running" | "neutral" | "pass";

export type ChipWords = Readonly<Record<ChipKind, string>>;

function countEntries(counts: GraphStatusCounts | undefined): { kind: ChipKind; count: number }[] {
  if (!counts) return [];
  return [
    { kind: "fail" as const, count: counts.failCount },
    { kind: "running" as const, count: counts.runningCount },
    { kind: "neutral" as const, count: counts.unknownCount },
    { kind: "pass" as const, count: counts.passCount },
  ].filter(entry => entry.count > 0);
}

export function hasStatusCounts(counts: GraphStatusCounts | undefined): boolean {
  return countEntries(counts).length > 0;
}

const KIND_MARK: Readonly<Record<ChipKind, string>> = { fail: "✗", running: "●", neutral: "○", pass: "✓" };
const countText = (kind: ChipKind, count: number) => `${KIND_MARK[kind]}${count}`;

export function statusCountChips(theme: Theme, counts: GraphStatusCounts | undefined, words: ChipWords): StatusChip[] {
  return countEntries(counts).map(({ kind, count }) => ({
    text: countText(kind, count),
    fg: kind === "neutral" ? theme.foreground : theme.background,
    bg: kind === "neutral" ? theme.backgroundElementActive : statusColor(theme, kind),
    tip: `${count} ${words[kind]}`,
    weight: KIND_WEIGHT[kind],
  }));
}

const tabOf = (opens: (() => string | undefined) | undefined) => {
  const tab = opens?.();
  return tab ? { tab } : undefined;
};

export function chipsWidth(texts: readonly string[]): number {
  return texts.reduce((sum, text) => sum + text.length + 2, 0) + Math.max(0, texts.length - 1);
}

export const statusCountTexts = (counts: GraphStatusCounts | undefined): string[] =>
  countEntries(counts).map(entry => countText(entry.kind, entry.count));

export function statusCountChipsWidth(counts: GraphStatusCounts | undefined): number {
  return chipsWidth(statusCountTexts(counts));
}

export function StatusChips(
  props: Readonly<{
    chips: StatusChip[];
    width: number;
    paddingRight?: number;
    dimmed: boolean;
    placeholder?: string;
    opens?: () => string | undefined;
  }>,
) {
  const t = useT();
  const hoverTip = useHoverTip();
  const [hovered, setHovered] = createSignal<number | null>(null);
  const hot = (index: number) => hovered() === index && !!props.opens?.();
  const hintOf = useOpensHint();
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

export function providerTextColor(theme: Theme, active: boolean, dimmed: boolean): string {
  if (dimmed) return theme.foregroundMuted;
  return active ? theme.accent : theme.foregroundMuted;
}

export function twoColumnHeaders(firstLabel: string, secondLabel: string, paddingRight = 2) {
  return (props: Readonly<{ first: number; second: number; color: string }>) => (
    <>
      <box flexShrink={0} width={props.first} paddingRight={paddingRight}>
        <text wrapMode="none" truncate fg={props.color}>
          <strong>{firstLabel}</strong>
        </text>
      </box>
      <box flexShrink={0} width={props.second}>
        <text wrapMode="none" truncate fg={props.color}>
          <strong>{secondLabel}</strong>
        </text>
      </box>
    </>
  );
}
