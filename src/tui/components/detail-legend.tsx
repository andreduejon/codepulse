import { For, Show } from "solid-js";
import type { StatusCategory } from "../../core/status";
import type { Theme } from "../context/theme";
import { useT } from "../hooks/use-t";
import { statusColor } from "../utils/status-color";
import { statusIcon } from "../utils/status-icon";

/** One legend entry: its markers, each in its own colour, then a muted label. */
export type LegendItem = [markers: [string, (theme: Theme) => string][], label: string];

/** How a CI provider names a run that was stopped: GitHub `cancelled`, Jenkins `aborted`. */
export type CancelledWord = "cancelled" | "aborted";

/** A CI status in words, as its legend and its mark's tooltip say it. */
export function runStatusWord(category: StatusCategory, cancelled: CancelledWord): string {
  switch (category) {
    case "pass":
      return "passed";
    case "fail":
      return "failed";
    case "cancelled":
      return cancelled;
    case "unknown":
      return "unknown";
    default:
      return category;
  }
}

/** A mark before an event on the Dashboard: its icon and colour, and what it means in its legend's words. */
export interface EventMark {
  icon: string;
  color: (theme: Theme) => string;
  word: string;
}

/** How a run or build ended, as its mark: `✗`, failed. */
export const runMark = (status: StatusCategory, cancelled: CancelledWord): EventMark => ({
  icon: statusIcon(status),
  color: theme => statusColor(theme, status),
  word: runStatusWord(status, cancelled),
});

/** The marks of a CI tree (GitHub runs, Jenkins builds). Each names a cancelled run its own way. */
export function runLegend(cancelled: CancelledWord): LegendItem[] {
  return (["pass", "running", "queued", "fail", "skipped", "cancelled"] as const).map(category => [
    [[statusIcon(category), theme => statusColor(theme, category)]],
    runStatusWord(category, cancelled),
  ]);
}

/** Tab legend; DetailPanel renders it sticky below the scroll area. Items wrap whole in narrow panels. */
export function DetailLegend(props: { items: readonly LegendItem[] }) {
  const t = useT();
  return (
    <box flexDirection="row" flexWrap="wrap" width="100%" flexShrink={0} justifyContent="flex-end">
      <For each={props.items}>
        {([markers, label], index) => (
          <box flexDirection="row" flexShrink={0}>
            <Show when={index() > 0}>
              <text selectable={false} flexShrink={0} wrapMode="none">
                {"  "}
              </text>
            </Show>
            <For each={markers}>
              {([marker, color]) => (
                <text selectable={false} flexShrink={0} wrapMode="none" fg={color(t())}>
                  {`${marker} `}
                </text>
              )}
            </For>
            <text selectable={false} flexShrink={0} wrapMode="none" fg={t().foregroundMuted}>
              {label}
            </text>
          </box>
        )}
      </For>
    </box>
  );
}
