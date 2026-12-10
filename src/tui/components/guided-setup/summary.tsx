import type { MouseEvent } from "@opentui/core";
import { createMemo, For, Show } from "solid-js";
import { useT } from "../../hooks/use-t";
import { cutValue } from "../../utils/cut-value";
import { truncateCells } from "../../utils/terminal-text";
import { useHoverTip } from "../hover-tip";
import type { ProviderNeed } from "./changes";
import { ARROW, type Change, changeColumns, ROW_WIDTH, SUMMARY_INDENT } from "./model";
import { neededPhrase } from "./provider-rows";
import { SectionHeader } from "./setup-row";

/**
 * The Summary: what a provider on still needs, first (Enter saves anyway, it shows once it has them), then each change
 * Save writes under its step's name, before → after.
 */
export function SetupSummary(props: Readonly<{ needs: readonly ProviderNeed[]; changes: readonly Change[] }>) {
  const t = useT();
  const hoverTip = useHoverTip();

  /** A row of the Summary's: a name, then what it says right-aligned. */
  const summaryRow = (label: string, value: string, color: () => string) => (
    <box flexDirection="row" height={1} flexShrink={0} paddingX={4}>
      <text wrapMode="none" fg={t().foreground}>
        {truncateCells(label, 24)}
      </text>
      <box flexGrow={1} />
      <text wrapMode="none" fg={color()}>
        {cutValue(value, ROW_WIDTH - Math.min(label.length, 24) - 2)}
      </text>
    </box>
  );

  /**
   * The columns for what changes now: one for every step, so the arrows line up, but a step whose values the shared
   * columns would cut (a long label elsewhere) gets its own.
   */
  const columns = createMemo(() => {
    const shared = changeColumns(props.changes);
    const fits = (c: Change) =>
      c.label.length <= shared.label &&
      (c.entry
        ? c.after.length <= shared.before + ARROW.length + shared.after
        : c.before.length <= shared.before && c.after.length <= shared.after);
    const bySection = new Map<string, Change[]>();
    for (const c of props.changes) bySection.set(c.section, [...(bySection.get(c.section) ?? []), c]);
    return new Map([...bySection].map(([section, rs]) => [section, rs.every(fits) ? shared : changeColumns(rs)]));
  });

  /**
   * A change, under its step's name: its label, then before → after in the columns every row shares, or a list's entry
   * alone. Each cut only as far as its column needs, whole under the mouse.
   */
  const changeRow = (change: Change) => {
    const cols = columns().get(change.section) ?? changeColumns([change]);
    const label = truncateCells(change.label, cols.label);
    const before = change.entry ? "" : cutValue(change.before, cols.before);
    const after = cutValue(change.after, change.entry ? cols.before + ARROW.length + cols.after : cols.after);
    const isCut = label !== change.label || (!change.entry && before !== change.before) || after !== change.after;
    const whole = change.entry
      ? `${change.section} ${change.label}: ${change.after}`
      : `${change.section} ${change.label}: ${change.before} → ${change.after}`;
    return (
      <box
        flexDirection="row"
        height={1}
        flexShrink={0}
        paddingLeft={4 + SUMMARY_INDENT}
        paddingRight={4}
        onMouseOver={(event: MouseEvent) => hoverTip(event.target, isCut ? { text: whole } : null)}
        onMouseOut={() => hoverTip(null)}
      >
        <text wrapMode="none" width={cols.label + 2} flexShrink={0} fg={t().foreground}>
          {label}
        </text>
        <Show
          when={!change.entry}
          fallback={
            <text wrapMode="none" fg={t().foreground}>
              {after}
            </text>
          }
        >
          {/* The value before right-aligned in its column, so the arrows line up. */}
          <text wrapMode="none" fg={t().foregroundMuted}>
            {`${before.padStart(cols.before)}${ARROW}`}
            <span style={{ fg: t().foreground }}>{after}</span>
          </text>
        </Show>
      </box>
    );
  };

  return (
    <>
      <Show when={props.needs.length > 0}>
        <SectionHeader label="Still needed" spaced={false} />
        <For each={props.needs}>
          {need => summaryRow(need.name, neededPhrase(need.missing, need.tools), () => t().warning)}
        </For>
      </Show>
      <SectionHeader label="Changes" spaced={props.needs.length > 0} />
      <Show
        when={props.changes.length > 0}
        fallback={
          <box paddingX={4}>
            <text wrapMode="none" fg={t().foregroundMuted}>
              None
            </text>
          </box>
        }
      >
        {/* Each step's name above its first change. */}
        <For each={props.changes}>
          {(change, at) => (
            <>
              <Show when={props.changes[at() - 1]?.section !== change.section}>
                <box flexDirection="row" height={1} flexShrink={0} paddingX={4}>
                  <text wrapMode="none" fg={t().foreground}>
                    <strong>{change.section}</strong>
                    <Show when={change.note}>
                      <span style={{ fg: t().foregroundMuted }}>{`  ${change.note}`}</span>
                    </Show>
                  </text>
                </box>
              </Show>
              {changeRow(change)}
            </>
          )}
        </For>
      </Show>
    </>
  );
}
