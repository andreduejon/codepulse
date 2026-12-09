import { expect, test } from "bun:test";
import { colorBlindProblems } from "../../testing/theme-color-blind";
import { themes } from "./theme";

// The rules, their reasons and how a fix is found: src/testing/theme-color-blind.ts.
for (const [id, theme] of Object.entries(themes)) {
  test(`${theme.name} (${id}) tells its statuses, severities, diff, providers and lanes apart with colour blindness`, () => {
    expect(colorBlindProblems(theme)).toEqual([]);
  });
}
