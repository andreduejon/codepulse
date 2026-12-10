import { expect, test } from "bun:test";
import { wrapWords } from "../../utils/wrap-words";
import { FIXED_STEPS, ROW_WIDTH, type SetupProvider, type SetupRow } from "./model";
import { setupSteps, stepListHeight, summaryHeight, themeRows } from "./step-rows";

test("every step, a provider's between the Dashboard and Preferences, however many are on", () => {
  const providers = [
    { id: "github", name: "GitHub" },
    { id: "snyk", name: "Snyk" },
  ] as SetupProvider[];
  expect(setupSteps(providers).map(step => step.id)).toEqual([
    FIXED_STEPS.welcome.id,
    FIXED_STEPS.general.id,
    FIXED_STEPS.theme.id,
    FIXED_STEPS.dashboard.id,
    "provider:github",
    "provider:snyk",
    FIXED_STEPS.preferences.id,
    FIXED_STEPS.save.id,
  ]);
});

test("the themes: predefined, then custom under their own heading when there are any", () => {
  const labels = (rows: SetupRow[]) => rows.map(row => `${row.kind}:${"label" in row ? row.label : ""}`);
  expect(labels(themeRows([{ id: "a", name: "Aurora" }]))).toEqual(["header:Predefined", "theme:Aurora"]);
  expect(
    labels(
      themeRows([
        { id: "mine", name: "Mine", custom: true },
        { id: "a", name: "Aurora" },
      ]),
    ),
  ).toEqual(["header:Predefined", "theme:Aurora", "header:Custom", "theme:Mine"]);
});

test("a step's lines: a heading takes a line above it after the first, a note its wrapped lines and a gap", () => {
  const long = "word ".repeat(Math.ceil((ROW_WIDTH * 2) / 5)).trim();
  const rows: SetupRow[] = [
    { kind: "header", label: "Welcome" },
    { kind: "note", text: long },
    { kind: "info", label: "Path", value: () => "/w", explanation: "" },
    { kind: "header", label: "Requirements" },
  ];
  const noteLines = wrapWords(long, ROW_WIDTH).length;
  expect(noteLines).toBeGreaterThan(1);
  expect(stepListHeight(rows)).toBe(1 + noteLines + 1 + 1 + 2);
  expect(stepListHeight(rows, 5)).toBe(stepListHeight(rows) + 5);
  // The Summary: what is still needed with its heading and gap, then the changes under their steps' names.
  expect(summaryHeight(0, 0, 0)).toBe(2);
  expect(summaryHeight(2, 3, 2)).toBe(1 + 2 + 2 + 5);
});
