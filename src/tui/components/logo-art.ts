/**
 * codepulse logo — lowercase, dual-tone blocks with half-block shadows.
 *
 * each logo segment: [text, colorType]
 *   "code"   → theme.foregroundMuted
 *   "pulse"  → theme.accent
 *   "shadow" → theme.border
 *   "space"  → transparent spacer
 */
export type ColorType = "c" | "p" | "s" | "_";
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

export const LOGO_ROWS: readonly (readonly Seg[])[] = ART.map(line => {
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
