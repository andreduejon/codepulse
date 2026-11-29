/** How far apart two colours must be for a 20% step from one toward the other to show (0 same, 1 black to white). */
const SHOWS = 0.15;
/** How far a badge's fill moves under the mouse. */
const STEP = 0.2;

const channels = (hex: string): number[] | null =>
  /^#[0-9a-f]{6}$/i.test(hex) ? [1, 3, 5].map(i => Number.parseInt(hex.slice(i, i + 2), 16)) : null;

/** `color` the share `amount` of the way to `target`, both `#rrggbb`; another form comes back as it is. */
export function mixHex(color: string, target: string, amount: number): string {
  const from = channels(color);
  const to = channels(target);
  if (!from || !to) return color;
  return `#${from
    .map((value, i) =>
      Math.round(value + ((to[i] ?? value) - value) * amount)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/** 0 for the same colour, 1 from black to white. */
function distance(a: string, b: string): number {
  const x = channels(a);
  const y = channels(b);
  if (!x || !y) return 1;
  return Math.hypot(...x.map((value, i) => value - (y[i] ?? value))) / Math.hypot(255, 255, 255);
}

/**
 * A badge's fill under the mouse: 20% toward the theme's text colour (lighter in a dark theme, darker in a light one);
 * toward its background instead when the fill is so near the text colour that the step would not show.
 */
export function hoverFill(fill: string, theme: { foreground: string; background: string }): string {
  return mixHex(fill, distance(fill, theme.foreground) < SHOWS ? theme.background : theme.foreground, STEP);
}
