/**
 * Colours mixed as the eye sees them: in CIELAB (D65), where a step in each channel looks about the same size, unlike
 * sRGB's. For a shade a theme doesn't name, derived from two it does (Sonar's rating B, between A's and C's).
 */
type Lab = [number, number, number];

const channels = (hex: string) =>
  [0, 2, 4].map(i => Number.parseInt(hex.replace("#", "").slice(i, i + 2), 16) / 255) as Lab;
const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);
const EPSILON = 216 / 24389;
const KAPPA = 24389 / 27;

function toLab(hex: string): Lab {
  const [r, g, b] = channels(hex).map(linear) as Lab;
  const x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047;
  const y = r * 0.2126 + g * 0.7152 + b * 0.0722;
  const z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;
  const f = (t: number) => (t > EPSILON ? Math.cbrt(t) : (KAPPA * t + 16) / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

function fromLab([l, a, b]: Lab): string {
  const fy = (l + 16) / 116;
  const fx = fy + a / 500;
  const fz = fy - b / 200;
  const inverse = (t: number) => (t ** 3 > EPSILON ? t ** 3 : (116 * t - 16) / KAPPA);
  const x = inverse(fx) * 0.95047;
  const y = inverse(fy);
  const z = inverse(fz) * 1.08883;
  const rgb = [
    3.2406 * x - 1.5372 * y - 0.4986 * z,
    -0.9689 * x + 1.8758 * y + 0.0415 * z,
    0.0557 * x - 0.204 * y + 1.057 * z,
  ];
  return `#${rgb
    .map(c =>
      Math.round(Math.min(1, Math.max(0, gamma(c))) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

/** `from` moved `t` of the way to `to` (0 is `from`, 1 is `to`), then `lighter` lighter (negative: darker), in CIELAB. */
export function mixLab(from: string, to: string, t: number, lighter = 0): string {
  const a = toLab(from);
  const b = toLab(to);
  const mixed = a.map((value, i) => value + ((b[i] as number) - value) * t) as Lab;
  mixed[0] += lighter;
  return fromLab(mixed);
}
