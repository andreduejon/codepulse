import { addDebugEvent } from "../../core/debug-events";
import { DEFAULT_THEME } from "../../core/settings/config";
import { type CustomTheme, currentThemeId, PROVIDER_THEME_COLORS, type Theme, themes } from "./theme";

type ColorKey = Exclude<keyof Theme, "name">;
const colorKeys = Object.keys(themes[DEFAULT_THEME] as Theme).filter(key => key !== "name") as ColorKey[];
// Unlike $, this end assertion also rejects a trailing newline.
const validId = /^[a-z0-9]+(?:-[a-z0-9]+)*(?![\s\S])/;
const validHex = /^#[0-9a-fA-F]{6}(?![\s\S])/;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseTheme(id: string, value: unknown): CustomTheme {
  if (id.length > 64 || !validId.test(id)) throw new Error("invalid theme ID");
  if (Object.hasOwn(themes, id) || Object.hasOwn(Object.prototype, id) || id === "prototype") {
    throw new Error("reserved theme ID");
  }
  if (!isObject(value)) throw new Error("definition must be an object");
  if (Object.keys(value).some(key => key !== "name" && key !== "base" && key !== "colors")) {
    throw new Error("unknown definition field");
  }
  if (typeof value.name !== "string" || !value.name.trim() || value.name.length > 64 || /\p{Cc}/u.test(value.name)) {
    throw new Error("invalid theme name");
  }
  let base: string | undefined;
  if (Object.hasOwn(value, "base")) {
    const named = typeof value.base === "string" ? currentThemeId(value.base) : undefined;
    if (named === undefined || !Object.hasOwn(themes, named)) {
      throw new Error("base must be a predefined theme ID");
    }
    base = named;
  }
  if (!isObject(value.colors)) throw new Error('"colors" must be an object');
  const suppliedKeys = Object.keys(value.colors);
  if (suppliedKeys.some(key => !colorKeys.includes(key as ColorKey))) throw new Error("unknown colour field");

  const theme = { name: value.name } as Theme;
  const baseTheme = base ? themes[base] : undefined;
  // Every color, the newest too (dashboardFg, dashboardBg): a standalone theme names what it lacks. A provider's pair
  // may be missing (a theme made before the provider): it comes from the theme's own accent and background.
  const colors = value.colors;
  const fallbacks: Partial<Record<ColorKey, ColorKey>> = PROVIDER_THEME_COLORS;
  const missing = base ? [] : colorKeys.filter(key => !Object.hasOwn(colors, key) && !fallbacks[key]);
  if (missing.length > 0) throw new Error(`standalone theme is missing colours: ${missing.join(", ")}`);
  for (const key of colorKeys) {
    const supplied = Object.hasOwn(value.colors, key);
    const fallback = fallbacks[key];
    const color = supplied
      ? value.colors[key]
      : (baseTheme?.[key] ?? (fallback === undefined ? undefined : colors[fallback]));
    if (key === "graphColors") {
      if (
        !Array.isArray(color) ||
        color.length === 0 ||
        !color.every(entry => typeof entry === "string" && validHex.test(entry))
      ) {
        throw new Error('"graphColors" must be a nonempty array of #RRGGBB colours');
      }
      theme.graphColors = color.map(entry => entry.toLowerCase());
    } else {
      if (typeof color !== "string" || !validHex.test(color)) throw new Error("colours must use #RRGGBB");
      theme[key] = color.toLowerCase();
    }
  }
  return { id, theme, ...(base ? { base } : {}), overrides: base ? (suppliedKeys as ColorKey[]) : [] };
}

/** The custom themes in the themes file's text (read by the root); what is wrong in it goes to Debug. */
export function parseCustomThemes(file: { path: string; contents: string } | null): CustomTheme[] {
  if (!file) return [];
  const { path, contents } = file;
  let parsed: unknown;
  try {
    parsed = JSON.parse(contents);
  } catch {
    addDebugEvent({ source: "error", message: `${path}: invalid themes JSON` });
    return [];
  }
  if (!isObject(parsed)) {
    addDebugEvent({ source: "error", message: `${path}: themes must be an object` });
    return [];
  }

  const customThemes: CustomTheme[] = [];
  for (const [id, value] of Object.entries(parsed)) {
    try {
      customThemes.push(parseTheme(id, value));
    } catch (error) {
      const label = id.length <= 64 && validId.test(id) ? ` theme "${id}"` : " theme entry";
      addDebugEvent({ source: "error", message: `${path}:${label}: ${(error as Error).message}` });
    }
  }
  return customThemes;
}
