/**
 * How two colours compare, as the themes' test measures them: WCAG 2's contrast ratio (1 the same colour,
 * 21 black on white) and CIEDE2000, the standard difference between two colours as the eye sees it. And how a colour
 * looks with colour blindness, and in OKLCH, where a fix turns a hue or moves a lightness.
 */
type Rgb = [number, number, number];
const rgb = (hex: string): Rgb => {
  const value = hex.replace("#", "");
  return [0, 2, 4].map(i => Number.parseInt(value.slice(i, i + 2), 16)) as Rgb;
};
const linear = (channel: number) => {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const luminance = (hex: string) => {
  const [r, g, b] = rgb(hex).map(linear) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
/** WCAG 2's contrast ratio. */
export const contrast = (a: string, b: string): number => {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (light + 0.05) / (dark + 0.05);
};
const lab = (hex: string): Rgb => {
  const [r, g, b] = rgb(hex).map(linear) as Rgb;
  const x = (r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047;
  const y = r * 0.2126 + g * 0.7152 + b * 0.0722;
  const z = (r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t) / 116 + 16 / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
};
const rad = (deg: number) => (deg * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;
/** CIEDE2000 (Sharma, Wu and Dalal's formulation), between two sRGB colours. */
export const deltaE2000 = (a: string, b: string): number => deltaE2000Lab(lab(a), lab(b));
/** CIEDE2000 between two CIELAB colours. */
export const deltaE2000Lab = ([l1, a1, b1]: Rgb, [l2, a2, b2]: Rgb): number => {
  const c1 = Math.hypot(a1, b1);
  const c2 = Math.hypot(a2, b2);
  const cMean = (c1 + c2) / 2;
  const g = 0.5 * (1 - Math.sqrt(cMean ** 7 / (cMean ** 7 + 25 ** 7)));
  const ap1 = (1 + g) * a1;
  const ap2 = (1 + g) * a2;
  const cp1 = Math.hypot(ap1, b1);
  const cp2 = Math.hypot(ap2, b2);
  const hue = (bb: number, ap: number) => (bb === 0 && ap === 0 ? 0 : (deg(Math.atan2(bb, ap)) + 360) % 360);
  const hp1 = hue(b1, ap1);
  const hp2 = hue(b2, ap2);
  const dL = l2 - l1;
  const dC = cp2 - cp1;
  let dh = 0;
  if (cp1 * cp2 !== 0) {
    dh = hp2 - hp1;
    if (dh > 180) dh -= 360;
    else if (dh < -180) dh += 360;
  }
  const dH = 2 * Math.sqrt(cp1 * cp2) * Math.sin(rad(dh / 2));
  const lMean = (l1 + l2) / 2;
  const cpMean = (cp1 + cp2) / 2;
  let hMean = hp1 + hp2;
  if (cp1 * cp2 !== 0) {
    if (Math.abs(hp1 - hp2) <= 180) hMean /= 2;
    else hMean = hp1 + hp2 < 360 ? (hMean + 360) / 2 : (hMean - 360) / 2;
  }
  const t =
    1 -
    0.17 * Math.cos(rad(hMean - 30)) +
    0.24 * Math.cos(rad(2 * hMean)) +
    0.32 * Math.cos(rad(3 * hMean + 6)) -
    0.2 * Math.cos(rad(4 * hMean - 63));
  const dTheta = 30 * Math.exp(-(((hMean - 275) / 25) ** 2));
  const rc = 2 * Math.sqrt(cpMean ** 7 / (cpMean ** 7 + 25 ** 7));
  const sl = 1 + (0.015 * (lMean - 50) ** 2) / Math.sqrt(20 + (lMean - 50) ** 2);
  const sc = 1 + 0.045 * cpMean;
  const sh = 1 + 0.015 * cpMean * t;
  const rt = -Math.sin(rad(2 * dTheta)) * rc;
  return Math.sqrt((dL / sl) ** 2 + (dC / sc) ** 2 + (dH / sh) ** 2 + rt * (dC / sc) * (dH / sh));
};

const unlinear = (c: number) => {
  const v = Math.min(1, Math.max(0, c));
  return Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
};
const hex = (channels: readonly number[]) =>
  `#${channels.map(channel => unlinear(channel).toString(16).padStart(2, "0")).join("")}`;

/** A kind of colour blindness: red-weak (protan), green-weak (deutan), blue-weak (tritan), each at its fullest. */
export type ColorBlindness = "protanopia" | "deuteranopia" | "tritanopia";
export const COLOR_BLINDNESS: readonly ColorBlindness[] = ["protanopia", "deuteranopia", "tritanopia"];
/** Machado, Oliveira and Fernandes (2009), severity 1, on linear RGB: each row sums to 1, so greys stay. */
const MACHADO: Record<ColorBlindness, readonly (readonly [number, number, number])[]> = {
  protanopia: [
    [0.152286, 1.052583, -0.204868],
    [0.114503, 0.786281, 0.099216],
    [-0.003882, -0.048116, 1.051998],
  ],
  deuteranopia: [
    [0.367322, 0.860646, -0.227968],
    [0.280085, 0.672501, 0.047413],
    [-0.01182, 0.04294, 0.968881],
  ],
  tritanopia: [
    [1.255528, -0.076749, -0.178779],
    [-0.078411, 0.930809, 0.147602],
    [0.004733, 0.691367, 0.3039],
  ],
};
/** A colour as someone with this colour blindness sees it. */
export const simulate = (color: string, kind: ColorBlindness): string => {
  const lin = rgb(color).map(linear);
  return hex(MACHADO[kind].map(row => row.reduce((sum, weight, i) => sum + weight * (lin[i] as number), 0)));
};

/** A colour in OKLCH: lightness 0 to 1, chroma, hue in degrees. */
export type Oklch = [number, number, number];
/** Björn Ottosson's OKLab, as lightness, chroma and hue: a hue turned or a lightness moved keeps the rest as seen. */
export const toOklch = (color: string): Oklch => {
  const [r, g, b] = rgb(color).map(linear) as Rgb;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(A, B), (deg(Math.atan2(B, A)) + 360) % 360];
};
/** An OKLCH colour as hex, or null when a screen can't show it (outside sRGB). */
export const fromOklch = ([L, C, h]: Oklch): string | null => {
  const A = C * Math.cos(rad(h));
  const B = C * Math.sin(rad(h));
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const channels = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return channels.every(c => c >= -1e-4 && c <= 1 + 1e-4) ? hex(channels) : null;
};
