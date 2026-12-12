import { For, Show } from "solid-js";
import { isBasicLayout } from "../constants";
import { useT } from "../hooks/use-t";
import { useTerminalDimensions } from "../hooks/use-terminal-dimensions";
import { type ColorType, LOGO_HEIGHT, LOGO_ROWS } from "./logo-art";

/** Shared codepulse logo banner — renders the dual-tone block-art logo centered. */
export default function LogoBanner() {
  const t = useT();
  const fgFor = (kind: ColorType) =>
    kind === "c" ? t().foregroundMuted : kind === "p" ? t().accent : kind === "s" ? t().border : t().backgroundPanel;

  return (
    <box flexDirection="column" alignItems="center" height={LOGO_HEIGHT} flexShrink={0} overflow="hidden">
      {/* Logo */}
      <box flexDirection="column" alignItems="flex-start" backgroundColor={t().backgroundPanel}>
        <For each={LOGO_ROWS}>
          {row => (
            <box flexDirection="row">
              <For each={row}>
                {seg => (
                  <text wrapMode="none" fg={fgFor(seg[1])}>
                    {seg[0]}
                  </text>
                )}
              </For>
            </box>
          )}
        </For>
      </box>
    </box>
  );
}

/** The logo above a screen's content and the 2 rows under it: none in the basic layout (below 90 columns or 30 rows). */
export function ScreenLogo() {
  const dimensions = useTerminalDimensions();
  return (
    <Show when={!isBasicLayout(dimensions())}>
      <LogoBanner />
      <box height={2} flexShrink={0} />
    </Show>
  );
}
