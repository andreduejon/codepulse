/** Built-in theme color palettes; every exported constant satisfies Theme. */
import type { Theme } from "./theme";

interface ThemeSpec {
  name: string;
  /** [background, backgroundPanel, backgroundElement, backgroundElementActive, border] */
  bg: readonly [string, string, string, string, string];
  /** [foreground, foregroundMuted, primary, accent] */
  fg: readonly [string, string, string, string];
  /** [error, warning, success] */
  status: readonly [string, string, string];
  /** [severityHigh, severityLow, severityMedium?] (severityCritical defaults to error, medium to warning) */
  sev: readonly [string, string, string?];
  /** [diffAddedBg, diffRemovedBg, diffRemoved?, diffAdded?] (diffAdded defaults to success, diffRemoved to error) */
  diff: readonly [string, string, string?, string?];
  /** [githubActionsBg, jenkinsBg, snykBg, openShiftBg, sonarBg, dashboardBg] */
  badges: readonly [string, string, string, string, string, string];
  graphColors: readonly string[];
  info?: string;
  badgeFg?: string;
  sonarFg?: string;
}

function defineTheme(s: ThemeSpec): Theme {
  const [background, backgroundPanel, backgroundElement, backgroundElementActive, border] = s.bg;
  const [foreground, foregroundMuted, primary, accent] = s.fg;
  const [error, warning, success] = s.status;
  const [severityHigh, severityLow, severityMedium = warning] = s.sev;
  const [diffAddedBg, diffRemovedBg, diffRemoved = error, diffAdded = success] = s.diff;
  const [githubActionsBg, jenkinsBg, snykBg, openShiftBg, sonarBg, dashboardBg] = s.badges;
  const fg = s.badgeFg ?? background;
  return {
    name: s.name,
    background,
    backgroundPanel,
    backgroundElement,
    backgroundElementActive,
    foreground,
    foregroundMuted,
    border,
    primary,
    gitBg: accent,
    accent,
    info: s.info ?? primary,
    error,
    warning,
    success,
    severityCritical: error,
    severityHigh,
    severityMedium,
    severityLow,
    graphColors: [...s.graphColors],
    diffAdded,
    diffRemoved,
    diffAddedBg,
    diffRemovedBg,
    githubActionsFg: fg,
    githubActionsBg,
    jenkinsFg: fg,
    jenkinsBg,
    snykFg: fg,
    snykBg,
    openShiftFg: fg,
    openShiftBg,
    sonarFg: s.sonarFg ?? fg,
    sonarBg,
    dashboardFg: fg,
    dashboardBg,
  };
}

export const codepulseOriginal = defineTheme({
  name: "Codepulse Original",
  bg: ["#1c1c1e", "#161617", "#252529", "#2d2d33", "#2d2d33"],
  fg: ["#eef0f2", "#7c8490", "#e08a5c", "#ffdf8f"],
  info: "#5ccfe6",
  status: ["#e1707f", "#eaab50", "#a5d6a2"],
  sev: ["#e08a5c", "#56b6c2", "#f3bd65"],
  diff: ["#1e231f", "#291e20", "#e1707f", "#a6e3a1"],
  badgeFg: "#161617",
  sonarFg: "#1c1c1e",
  badges: ["#61afef", "#e08a5c", "#a380df", "#d17277", "#a6e3a1", "#56b6c2"],
  graphColors: [
    "#a380df",
    "#568ac0",
    "#56b6c2",
    "#9be09d",
    "#deaf61",
    "#fab387",
    "#e08a5c",
    "#d17277",
    "#e8e4e1",
    "#8a8584",
    "#b48ead",
    "#8fbcbb",
  ],
});

export const catppuccinMocha = defineTheme({
  name: "Catppuccin Mocha",
  bg: ["#1e1e2e", "#11111b", "#313244", "#393a4a", "#45475a"],
  fg: ["#cdd6f4", "#81869e", "#89b4fa", "#f8c0e9"],
  status: ["#f38ba8", "#f9e2af", "#82c47d"],
  sev: ["#f5a777", "#89dceb"],
  diff: ["#2e363c", "#382b3d"],
  badges: ["#89b4fa", "#fabd2f", "#bb9ede", "#eba0ac", "#fab387", "#94e2d5"],
  graphColors: [
    "#f38ba8",
    "#98db92",
    "#89b4fa",
    "#eba0ac",
    "#74c7ec",
    "#94e2d5",
    "#fab387",
    "#cba6f7",
    "#f2cdcd",
    "#89dceb",
    "#b4befe",
    "#f9e2af",
  ],
});

export const tokyoNight = defineTheme({
  name: "Tokyo Night",
  bg: ["#1a1b26", "#16161e", "#292e42", "#222638", "#3b4261"],
  fg: ["#c0caf5", "#7781af", "#7aa2f7", "#bb9af7"],
  status: ["#f7768e", "#ffd98a", "#73daca"],
  sev: ["#f5925a", "#73daca"],
  diff: ["#2a302e", "#352632"],
  badges: ["#7099d9", "#e2b682", "#ff54a7", "#ff9e64", "#24c0db", "#73daca"],
  graphColors: [
    "#f7768e",
    "#aed587",
    "#7099d9",
    "#e0af68",
    "#bb9af7",
    "#73daca",
    "#ff9e64",
    "#7dcfff",
    "#ccd4f7",
    "#2ac3de",
    "#b4f9f8",
    "#ff007c",
  ],
});

export const dracula = defineTheme({
  name: "Dracula",
  bg: ["#282a36", "#1e1f29", "#44475a", "#2c334b", "#44475a"],
  fg: ["#f8f8f2", "#8490b6", "#bd93f9", "#ff79c6"],
  status: ["#ff5555", "#f1fa8c", "#2df1ad"],
  sev: ["#f8b266", "#8be9fd"],
  diff: ["#2d433e", "#422f3a", "#ff6f6f"],
  badges: ["#8be9fd", "#f4fd9b", "#caa9fa", "#f5ae62", "#ff9c9c", "#50fa7b"],
  graphColors: [
    "#ff5555",
    "#50fa7b",
    "#bd93f9",
    "#f4fd9b",
    "#ff79c6",
    "#8be9fd",
    "#ffb86c",
    "#8490b8",
    "#f8f8f2",
    "#ff6e6e",
    "#69ff94",
    "#d6acff",
  ],
});

export const nord = defineTheme({
  name: "Nord",
  bg: ["#2e3440", "#242933", "#3b4252", "#485164", "#434c5e"],
  fg: ["#eceff4", "#9aa1a6", "#88c0d0", "#b691af"],
  status: ["#bf616a", "#fad484", "#a3be8c"],
  sev: ["#d08770", "#8fbcbb"],
  diff: ["#3c4549", "#3f3945", "#d3949f"],
  badges: ["#96c9d5", "#ebcb8b", "#9bb0cb", "#d3a39c", "#d1e7ed", "#a3be8c"],
  graphColors: [
    "#cf8990",
    "#a3be8c",
    "#81a1c1",
    "#cf8990",
    "#d8dee9",
    "#88c0d0",
    "#d18a74",
    "#b691af",
    "#83a1c6",
    "#8fbcbb",
    "#a3be8c",
    "#ebcb8b",
  ],
});

export const oneDark = defineTheme({
  name: "One Dark Pro",
  bg: ["#282c34", "#21252b", "#2e333f", "#313540", "#3e4451"],
  fg: ["#b2b9c5", "#8a93a1", "#61afef", "#c678dd"],
  status: ["#dd6972", "#fee185", "#98c379"],
  sev: ["#d5985e", "#56b6c2"],
  diff: ["#353e3c", "#3e343c", "#e48392"],
  badges: ["#67b5f6", "#e5c07b", "#e47d85", "#d19a66", "#73bda8", "#56b6c2"],
  graphColors: [
    "#e17079",
    "#abb2bf",
    "#98c379",
    "#f5cc7f",
    "#8c93a1",
    "#56b6c2",
    "#d19a66",
    "#cf7d75",
    "#67b5f6",
    "#c678dd",
    "#73bda8",
    "#d8985f",
  ],
});

export const gruvbox = defineTheme({
  name: "Gruvbox Dark",
  bg: ["#282828", "#1d2021", "#3c3836", "#504945", "#504945"],
  fg: ["#ebdbb2", "#a89984", "#83a598", "#d48695"],
  status: ["#e04432", "#d79921", "#bfe86a"],
  sev: ["#ef7f2e", "#8ec07c", "#fabd2f"],
  diff: ["#393a28", "#412c29", "#fc6b5a"],
  badges: ["#89a99d", "#fabd2f", "#a8a837", "#fe8019", "#fc7d6e", "#92bf82"],
  graphColors: [
    "#fb5441",
    "#afb112",
    "#84a49b",
    "#fabd2f",
    "#d3869b",
    "#8ec07c",
    "#ef8b49",
    "#e8655f",
    "#98971a",
    "#509b9e",
    "#be7c9a",
    "#689d6a",
  ],
});

export const monokai = defineTheme({
  name: "Monokai Pro",
  bg: ["#2d2a2e", "#221f22", "#403e41", "#484649", "#5b595c"],
  fg: ["#fcfcfa", "#939293", "#78dce8", "#ab9df2"],
  status: ["#ff6188", "#ffd866", "#9ce19f"],
  sev: ["#fc9867", "#78dce8"],
  diff: ["#3c3f37", "#463139", "#ff7094"],
  badges: ["#78dce8", "#ffd866", "#ff82a1", "#fc9867", "#fedccb", "#acda80"],
  graphColors: [
    "#ff6188",
    "#acda80",
    "#78dce8",
    "#ffd866",
    "#acda80",
    "#fc9867",
    "#ffd866",
    "#c1c0c0",
    "#ff6188",
    "#ab9df2",
    "#78da78",
    "#fcfcfa",
  ],
});

export const ayuDark = defineTheme({
  name: "Ayu Mirage",
  bg: ["#1f2430", "#171b24", "#262b3b", "#2a3141", "#2d3446"],
  fg: ["#cbccc6", "#838b98", "#5ccfe6", "#ffdf8f"],
  status: ["#ff3333", "#f29e4c", "#c0f7ad"],
  sev: ["#e5a065", "#5ccfe6", "#ffcc66"],
  diff: ["#323b39", "#3a2630", "#ff5757"],
  badges: ["#58cce3", "#ff5757", "#d4bfff", "#ffa759", "#a6e3a1", "#95e6cb"],
  graphColors: [
    "#ff4242",
    "#c0e88b",
    "#58cce3",
    "#ffcc66",
    "#d4bfff",
    "#95e6cb",
    "#ffa759",
    "#f28779",
    "#cbccc6",
    "#73d0ff",
    "#ffdfb3",
    "#f29e74",
  ],
});

export const synthwave = defineTheme({
  name: "Synthwave '84",
  bg: ["#262335", "#1c1926", "#342f49", "#453d64", "#49416a"],
  fg: ["#ffffff", "#848bbd", "#f92aad", "#36f9f6"],
  status: ["#fe4450", "#fede5d", "#72f1b8"],
  sev: ["#efa328", "#36f9f6"],
  diff: ["#2f3c45", "#402738", "#fe606a"],
  badges: ["#fe6871", "#fede5d", "#c278ff", "#ff7edb", "#ffaa00", "#72f1b8"],
  graphColors: [
    "#fe4752",
    "#72f1b8",
    "#36f9f6",
    "#fede5d",
    "#f936b2",
    "#b863ff",
    "#ff7edb",
    "#03e8fc",
    "#f8f9fa",
    "#ff3d7e",
    "#00ffcc",
    "#ffaa00",
  ],
});

export const oliveGarden = defineTheme({
  name: "Olive Garden",
  bg: ["#1c1c1e", "#161617", "#252529", "#2d2d33", "#2d2d33"],
  fg: ["#eef0f2", "#7c8490", "#e08a5c", "#969d86"],
  info: "#5ccfe6",
  status: ["#e1707f", "#f3bd65", "#a5d6a2"],
  sev: ["#e08a5c", "#56b6c2"],
  diff: ["#1e231f", "#291e20", "#e1707f", "#a6e3a1"],
  badgeFg: "#161617",
  sonarFg: "#1c1c1e",
  badges: ["#6FA6A0", "#b8a676", "#9999C2", "#A88B72", "#e08a5c", "#a6e3a1"],
  graphColors: [
    "#92977D",
    "#e08a5c",
    "#bbb077",
    "#6FA6A0",
    "#e08a5c",
    "#B5A3C7",
    "#C0C79A",
    "#B7A36D",
    "#8CB9AB",
    "#A88B72",
    "#e08a5c",
    "#c0ba6e",
  ],
});

export const rosePine = defineTheme({
  name: "Rosé Pine",
  bg: ["#191724", "#14121d", "#26233a", "#242333", "#312f45"],
  fg: ["#e0def4", "#827f9a", "#c4a7e7", "#ebbcba"],
  status: ["#eb6f92", "#efbb71", "#a1ced6"],
  sev: ["#ebbcba", "#a1ced6"],
  diff: ["#292d3a", "#322231"],
  badges: ["#c4a7e7", "#f6c177", "#eb6f92", "#3f96b9", "#fce9cf", "#9ccfd8"],
  graphColors: [
    "#eb6f92",
    "#9ccfd8",
    "#c4a7e7",
    "#f6c177",
    "#ebbcba",
    "#3a8aaa",
    "#e0def4",
    "#938fab",
    "#eb6f92",
    "#9ccfd8",
    "#c4a7e7",
    "#f6c177",
  ],
});
