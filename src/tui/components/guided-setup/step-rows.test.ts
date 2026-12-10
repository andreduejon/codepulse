import { expect, test } from "bun:test";
import type { SettingsSection } from "../../../core/settings/provider-section";
import { wrapWords } from "../../utils/wrap-words";
import { FIXED_STEPS, ROW_WIDTH, type SetupProvider, type SetupRow } from "./model";
import {
  providerRows,
  requirementRows,
  type StepDraft,
  setupSteps,
  stepListHeight,
  summaryHeight,
  themeRows,
} from "./step-rows";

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

const java = { id: "java", label: "Java", neededFor: "Some CI uses Java to scan.", missing: "No scans. Install Java." };
const someCi = {
  id: "ci",
  name: "Some CI",
  settings: { enabled: false },
  rows: (settings: SettingsSection, update: (next: SettingsSection) => void) => [
    {
      kind: "editable" as const,
      label: "Server URL",
      get: () => String((settings as { server?: string }).server ?? ""),
      set: (server: string) => update({ ...settings, server } as SettingsSection),
    },
    { kind: "info" as const, label: "Not in the setup", get: () => "" },
  ],
  setup: {
    shows: "its runs",
    needs: "a server",
    sections: [{ header: "Server", rows: ["Server URL"] }],
    explanations: {},
  },
  suggestions: () => [],
} as unknown as SetupProvider;

/** A draft as the setup holds it, without Solid: the provider's settings and which tools were found. */
function draftWith(settings: SettingsSection, found?: boolean) {
  let held = settings;
  const draft = {
    draftOf: () => held,
    setDraft: (_: SetupProvider, next: SettingsSection) => {
      held = next;
    },
    group: () => "",
    requirementsOf: () => (held.enabled ? [java] : []),
    located: () => new Map(found === undefined ? [] : [["java", { found, version: found ? "21" : undefined }]]),
  } as unknown as StepDraft;
  return { draft, held: () => held };
}
const shown = (rows: SetupRow[]) =>
  rows.map(row => `${row.kind}:${"label" in row ? row.label : "text" in row ? row.text : ""}`);

test("a provider off: its switch and what it needs; on: the rows its setup names, then what it needs on this machine", () => {
  const off = draftWith({ enabled: false });
  expect(shown(providerRows(someCi, off.draft))).toEqual(["toggle:Enabled", "note:It needs a server."]);
  const toggle = providerRows(someCi, off.draft)[0];
  if (toggle.kind === "toggle") toggle.set(true);
  expect(off.held().enabled).toBe(true);
  expect(shown(providerRows(someCi, off.draft))).toEqual([
    "toggle:Enabled",
    "text:Server URL",
    "header:Requirements",
    "info:Java",
  ]);
});

test("a tool's row: its version where found, not found and what is missing where not, nothing before the check", () => {
  const value = (found?: boolean) => {
    const row = requirementRows(someCi, draftWith({ enabled: true }, found).draft)[1];
    return row.kind === "info" ? [row.value(), row.explanation, row.mark?.()] : [];
  };
  expect(value(true)).toEqual(["21", java.neededFor, true]);
  expect(value(false)).toEqual(["not found", java.missing, false]);
  expect(value()).toEqual(["", java.neededFor, null]);
  expect(requirementRows(someCi, draftWith({ enabled: false }).draft)).toEqual([]);
});
