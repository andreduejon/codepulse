import { useTerminalDimensions } from "@opentui/solid";
import { For, Show } from "solid-js";
import { isBasicLayout } from "../constants";
import { useT } from "../hooks/use-t";

/**
 * codepulse logo — lowercase, dual-tone blocks with half-block shadows.
 *
 * each logo segment: [text, colorType]
 *   "code"   → theme.foregroundMuted
 *   "pulse"  → theme.accent
 *   "shadow" → theme.border
 *   "space"  → transparent spacer
 */
type ColorType = "c" | "p" | "s" | "_";
type Seg = readonly [string, ColorType];

// Each row's block art splits into "code" (cols 0..27) and "pulse" (cols 28..62), with shadow (▌/▘) and spaces.
const ART = [
  "                  ██▌",
  "██████▌██████▌██████▌██████▌██████▌██▌ ██▌██▌    ██████▌██████▌",
  "██▌    ██▌ ██▌██▌ ██▌██▌ ██▌██▌ ██▌██▌ ██▌██▌    ██▌    ██▌ ██▌",
  "██▌    ██▌ ██▌██▌ ██▌██▀▀▀▀▘██▌ ██▌██▌ ██▌██▌    ▀▀▀▀██▌██▀▀▀▀▘",
  "██████▌██████▌██████▌██████▌██████▌██████▌██████▌██████▌██████▌",
  "                            ██▌",
] as const;

const PULSE_START = 28;

const LOGO_ROWS: readonly (readonly Seg[])[] = ART.map(line => {
  const segs: Seg[] = [];
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    const kind: ColorType = ch === " " ? "_" : ch === "▌" || ch === "▘" ? "s" : i < PULSE_START ? "c" : "p";
    const last = segs.at(-1);
    if (last && last[1] === kind) segs[segs.length - 1] = [last[0] + ch, kind];
    else segs.push([ch, kind]);
  }
  return segs;
});

/** Height of the logo in rows. */
export const LOGO_HEIGHT = LOGO_ROWS.length;
/** Width of the logo in characters (used to align content below it). */
export const LOGO_WIDTH = 63;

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
