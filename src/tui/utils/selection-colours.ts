import type { Theme } from "../context/theme";
import { mixHex } from "./hover-fill";

/**
 * How far a drag's mark moves from the selected row's background toward the copy's colour: its own text keeps its
 * colours on it. From that background, not the screen's, so the mark shows on a selected row and in a dialog too.
 */
export const SELECTION_DRAG_TINT = 0.3;
/**
 * How far a copy's mark moves from the drag's toward the muted text colour: the same hue, lighter and greyer, so a
 * copy shows as a quiet step and not a colour of its own. Less, a step at a time, where its text wouldn't read (3:1).
 */
export const SELECTION_COPY_LIFT = 0.35;
const LIFT_STEP = 0.05;
const READS = 3;

const isHex = (color: string) => /^#[0-9a-f]{6}$/i.test(color);

/** WCAG 2's relative luminance of a `#rrggbb` colour. */
function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map(i => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2's contrast ratio of two `#rrggbb` colours: 1 the same, 21 black on white. */
function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
}

/** A drag's mark: its background, the text keeping its colours. Undefined in a theme whose colours aren't `#rrggbb`. */
export function dragSelectionBg(theme: Theme): string | undefined {
  if (!isHex(theme.backgroundElement) || !isHex(theme.primary)) return undefined;
  return mixHex(theme.backgroundElement, theme.primary, SELECTION_DRAG_TINT);
}

/**
 * A copy's mark, `[background, text]`: the drag's tint (toward the error's colour when it failed), lifted toward the
 * muted text colour, with the theme's text or background colour on it, whichever reads better.
 */
export function copySelectionColours(theme: Theme, copied: boolean): [string, string] {
  const color = copied ? theme.primary : theme.error;
  if (![theme.backgroundElement, color, theme.foregroundMuted, theme.foreground, theme.background].every(isHex)) {
    return [color, theme.background];
  }
  const tint = mixHex(theme.backgroundElement, color, SELECTION_DRAG_TINT);
  const mark = (lift: number): [string, string] => {
    const bg = mixHex(tint, theme.foregroundMuted, lift);
    return [bg, contrast(theme.foreground, bg) >= contrast(theme.background, bg) ? theme.foreground : theme.background];
  };
  let lift = SELECTION_COPY_LIFT;
  let colours = mark(lift);
  while (contrast(...colours) < READS && lift > 0) {
    lift = Math.max(0, lift - LIFT_STEP);
    colours = mark(lift);
  }
  return colours;
}
