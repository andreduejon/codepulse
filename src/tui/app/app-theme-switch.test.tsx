import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { defaultConfig } from "../../core/settings/config";
import { mountApp } from "../../testing/app-harness";
import { withSetup } from "../../testing/ui-harness";
import { createThemeState } from "../context/theme";

test.each([
  ["no", undefined],
  ["an unknown", "removed-custom-theme"],
])(
  "switching repositories applies each repository's theme (%s theme falls back to the default)",
  async (_, secondTheme) => {
    const first = resolve("/repo/a-olive");
    const second = resolve("/repo/b-default");
    const themes: Record<string, string | undefined> = { [first]: "olive-garden", [second]: secondTheme };
    await withSetup(
      await mountApp({
        repo: first,
        width: 110,
        themeState: createThemeState("olive-garden"),
        config: path => (themes[path] ? { theme: themes[path] } : {}),
        displayConfig: { group: "g" },
        knownRepos: [
          { path: first, group: "g" },
          { path: second, group: "g" },
        ],
      }),
      async a => {
        expect(a.themeState.themeName()).toBe("olive-garden");
        await a.key("ARROW_RIGHT", { shift: true });
        expect(a.themeState.themeName()).toBe(defaultConfig().theme);
        await a.key("ARROW_LEFT", { shift: true });
        expect(a.themeState.themeName()).toBe("olive-garden");
      },
    );
  },
);
