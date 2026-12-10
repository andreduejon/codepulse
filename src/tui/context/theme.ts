import { type Accessor, createContext, createSignal, useContext } from "solid-js";
import { addDebugEvent } from "../../core/debug-events";
import { DEFAULT_THEME } from "../../core/settings/config";
import {
  ayuDark,
  catppuccinMocha,
  codepulseOriginal,
  dracula,
  gruvbox,
  monokai,
  nord,
  oliveGarden,
  oneDark,
  rosePine,
  synthwave,
  tokyoNight,
} from "./theme-definitions";

export interface Theme {
  name: string;
  background: string;
  backgroundPanel: string;
  backgroundElement: string;
  backgroundElementActive: string;
  foreground: string;
  foregroundMuted: string;
  border: string;
  primary: string;
  gitBg: string;
  accent: string;
  info: string;
  error: string;
  warning: string;
  success: string;
  severityCritical: string;
  severityHigh: string;
  severityMedium: string;
  severityLow: string;
  graphColors: string[];
  diffAdded: string;
  diffRemoved: string;
  diffAddedBg: string;
  diffRemovedBg: string;
  githubActionsFg: string;
  githubActionsBg: string;
  jenkinsFg: string;
  jenkinsBg: string;
  snykFg: string;
  snykBg: string;
  openShiftFg: string;
  openShiftBg: string;
  sonarFg: string;
  sonarBg: string;
  dashboardFg: string;
  dashboardBg: string;
}

/**
 * The built-in providers' badge colors: a theme made before one of them may lack its pair, which then comes from the
 * theme's accent (the badge) and background (its text). A new provider adds no keys: it picks its colors from the
 * theme's others.
 */
export const PROVIDER_THEME_COLORS = {
  githubActionsBg: "accent",
  githubActionsFg: "background",
  jenkinsBg: "accent",
  jenkinsFg: "background",
  snykBg: "accent",
  snykFg: "background",
  openShiftBg: "accent",
  openShiftFg: "background",
  sonarBg: "accent",
  sonarFg: "background",
} as const satisfies Partial<Record<keyof Theme, keyof Theme>>;

export interface CustomTheme {
  id: string;
  theme: Theme;
  base?: string;
  overrides: Exclude<keyof Theme, "name">[];
}

export const themes: Record<string, Theme> = {
  "codepulse-original": codepulseOriginal,
  "catppuccin-mocha": catppuccinMocha,
  "tokyo-night": tokyoNight,
  dracula: dracula,
  nord: nord,
  "one-dark": oneDark,
  gruvbox: gruvbox,
  monokai: monokai,
  "ayu-mirage": ayuDark,
  synthwave: synthwave,
  "rose-pine": rosePine,
  "olive-garden": oliveGarden,
};

export const themeNames = Object.keys(themes);

/** Ids a theme had before, as saved settings and custom themes' `base` may still name it. */
const RENAMED_THEMES: Readonly<Record<string, string>> = { "open-code-original": "codepulse-original" };
/** A theme id as it is now: a renamed one's new id, any other as it is. */
export const currentThemeId = (id: string): string =>
  (Object.hasOwn(RENAMED_THEMES, id) ? RENAMED_THEMES[id] : id) ?? id;

const ThemeContext = createContext<{
  theme: Accessor<Theme>;
  setTheme: (name: string) => void;
  themeName: Accessor<string>;
  themes: Record<string, Theme>;
  customThemes: readonly CustomTheme[];
}>();

export function createThemeState(initialTheme: string = DEFAULT_THEME, customThemes: readonly CustomTheme[] = []) {
  const registry = { ...themes, ...Object.fromEntries(customThemes.map(custom => [custom.id, custom.theme])) };
  const wanted = currentThemeId(initialTheme);
  const initialName = Object.hasOwn(registry, wanted) ? wanted : DEFAULT_THEME;
  if (initialName !== wanted) {
    addDebugEvent({
      source: "error",
      message: `Theme ${JSON.stringify(initialTheme)} unavailable. Using ${themes[DEFAULT_THEME]?.name ?? DEFAULT_THEME}.`,
    });
  }
  const [themeName, setThemeName] = createSignal(initialName);
  const theme = () => registry[themeName()];

  return {
    theme,
    setTheme: (name: string) => {
      const id = currentThemeId(name);
      if (Object.hasOwn(registry, id)) setThemeName(id);
    },
    themeName,
    themes: registry,
    customThemes,
    ThemeContext,
  };
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used within a ThemeProvider");
  return ctx;
}

export { ThemeContext };
