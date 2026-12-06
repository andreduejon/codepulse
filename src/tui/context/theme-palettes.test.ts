import { expect, test } from "bun:test";
import { paletteProblems } from "../../testing/theme-palette";
import { themes } from "./theme";

// The rules and their reasons: src/testing/theme-palette.ts.
for (const [id, theme] of Object.entries(themes)) {
  test(`${theme.name} (${id}) is readable, and its providers, statuses, severities and lanes tell apart`, () => {
    expect(paletteProblems(theme)).toEqual([]);
  });
}
