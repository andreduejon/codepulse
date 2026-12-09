import { expect, test } from "bun:test";
import { themes } from "../src/tui/context/theme";
import { providerAccent, providerColors } from "../src/tui/providers/colors";
import { BUILT_IN_MODULES } from "./test-helpers";

test("Git badge defaults to original accent and supports its own color independently", () => {
  for (const theme of Object.values(themes)) {
    expect(providerColors(theme, "git", BUILT_IN_MODULES).bg).toBe(theme.accent);
    expect(providerAccent(theme, "git", BUILT_IN_MODULES)).toBe(theme.gitBg);
    expect(providerColors({ ...theme, accent: "#ffffff", gitBg: "#123456" }, "git", BUILT_IN_MODULES)).toEqual({
      bg: "#123456",
      fg: theme.background,
    });
  }
});

test("Codepulse Original's Git keeps its yellow, distinct from Jenkins orange", () => {
  const theme = themes["codepulse-original"];
  expect(providerColors(theme, "git", BUILT_IN_MODULES).bg).toBe("#f3bd65");
  expect(providerColors(theme, "git", BUILT_IN_MODULES).bg).not.toBe(
    providerColors(theme, "jenkins", BUILT_IN_MODULES).bg,
  );
});

test("the Dashboard has its own badge colors, apart from every provider's in every predefined theme", () => {
  const providers = ["git", "github-actions", "jenkins", "openshift", "snyk"] as const;
  for (const theme of Object.values(themes)) {
    expect(providerColors(theme, "dashboard", BUILT_IN_MODULES)).toEqual({
      bg: theme.dashboardBg,
      fg: theme.dashboardFg,
    });
    for (const view of providers) expect(theme.dashboardBg).not.toBe(providerColors(theme, view, BUILT_IN_MODULES).bg);
  }
});

test("a provider's color the theme doesn't have falls back on its own: a theme made before the provider still works", () => {
  const theme = themes["catppuccin-mocha"];
  // A module reading theme keys an older custom theme lacks: both missing, then one.
  const reads = (colors: { bg?: string; fg?: string }) =>
    [
      { definition: { id: "new-ci", displayName: "New CI" }, colors: () => colors },
    ] as unknown as typeof BUILT_IN_MODULES;
  expect(providerColors(theme, "new-ci", reads({}))).toEqual({ bg: theme.accent, fg: theme.background });
  expect(providerColors(theme, "new-ci", reads({ bg: "#123456" }))).toEqual({ bg: "#123456", fg: theme.background });
  expect(providerColors(theme, "unknown", BUILT_IN_MODULES)).toEqual({ bg: theme.accent, fg: theme.background });
});
