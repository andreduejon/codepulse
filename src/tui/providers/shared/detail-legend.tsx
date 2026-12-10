import { For, Show } from "solid-js";
import type { StatusCategory } from "../../../core/status";
import type { Theme } from "../../context/theme";
import { useT } from "../../hooks/use-t";
import { statusIcon } from "../../utils/status-icon";
import { statusColor } from "./status";

export type LegendItem = [markers: [string, (theme: Theme) => string][], label: string];

export type CancelledWord = "cancelled" | "aborted";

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

export interface EventMark {
  icon: string;
  color: (theme: Theme) => string;
  word: string;
}

export const runMark = (status: StatusCategory, cancelled: CancelledWord): EventMark => ({
  icon: statusIcon(status),
  color: theme => statusColor(theme, status),
  word: runStatusWord(status, cancelled),
});

export function runLegend(cancelled: CancelledWord): LegendItem[] {
  return (["pass", "running", "queued", "fail", "skipped", "cancelled"] as const).map(category => [
    [[statusIcon(category), theme => statusColor(theme, category)]],
    runStatusWord(category, cancelled),
  ]);
}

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
