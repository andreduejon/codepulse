import { describe, expect, test } from "bun:test";
import { badgeParts, bandLayout, bandOverflows, bandPieces, bandPosition, bandWidth, hiddenSteps } from "./band";
import { setupBanner } from "./banner";
import { footerLines, setupFooter } from "./footer";
import { FIXED_STEPS, ROW_WIDTH, type SelectableRow, type StepInfo } from "./model";

const steps = (count: number): StepInfo[] =>
  Array.from({ length: count }, (_, at) => ({ id: `step-${at}`, label: `Provider ${at}` }));

describe("the steps' band", () => {
  test("badges one column apart, a ✗ widening its own, arrows only when they overflow", () => {
    expect(
      badgeParts({ id: "a", label: "Jenkins" }, true)
        .map(p => p.text)
        .join(""),
    ).toBe(" Jenkins ✗ ");
    const few = bandLayout(steps(2), () => false);
    expect(few.map(b => [b.x, b.width])).toEqual([
      [0, 12],
      [13, 12],
    ]);
    expect(bandOverflows(few)).toBe(false);
    expect(bandWidth(false)).toBe(ROW_WIDTH);
    const many = bandLayout(steps(12), info => info.id === "step-3");
    expect(bandOverflows(many)).toBe(true);
    expect(many[4].x - many[3].x).toBe(15);
  });

  test("moving on shows the current badge whole with the next, cut badges ending in …", () => {
    const layout = bandLayout(steps(12), () => false);
    const width = bandWidth(true);
    const start = bandPosition(layout, "step-0", width, { at: 0, index: 0 });
    expect(start.at).toBe(0);
    const later = bandPosition(layout, "step-7", width, start);
    const current = layout[7];
    const next = layout[8];
    expect(later.at).toBeLessThanOrEqual(current.x);
    expect(next.x + next.width).toBeLessThanOrEqual(later.at + width);
    expect(layout.some(b => b.x === later.at)).toBe(true);
    expect(hiddenSteps(layout, later.at, width, -1).length).toBeGreaterThan(0);
    const pieces = bandPieces(layout, later.at, width);
    expect(pieces.every(p => p.left >= 0 && p.left < width)).toBe(true);
    expect(pieces.at(-1)?.cutEnd || pieces.at(-1)?.stub || pieces.at(-1)?.markOnly).toBe(true);
  });
});

describe("the setup's footer and banner", () => {
  const toggle: SelectableRow = {
    kind: "toggle",
    label: "Enabled",
    value: () => true,
    set: () => {},
    explanation: "On or off.",
  };
  const entry: SelectableRow = {
    kind: "entry",
    label: "Job 1",
    value: () => "https://ci/job/a",
    forget: () => {},
    explanation: "A job.",
  };
  const actions = { activate: () => {}, forget: () => {}, leave: () => {}, save: () => {} };
  const state = {
    step: "provider:jenkins",
    row: toggle,
    selectable: [toggle, entry],
    editing: false,
    list: "none" as const,
    done: false,
    scrolls: false,
  };

  test("Enter's hint is the row's, the widest the step's, leaving on the second line", () => {
    const footer = setupFooter(state, actions);
    expect(footer.action.map(h => h.desc)).toEqual([" toggle"]);
    expect(footer.widest.map(h => h.desc)).toEqual([" copy", " remove"]);
    const lines = footerLines(footer, false);
    expect(lines[1]?.map(h => h.key)).toEqual(["esc", "q"]);
    expect(setupFooter({ ...state, step: FIXED_STEPS.save.id }, actions).action.map(h => h.desc)).toEqual([" save"]);
  });

  test("a field's list open: Enter chooses, Copy from's confirms, none chosen it confirms; closed, ↓ opens it", () => {
    const field: SelectableRow = {
      kind: "text",
      label: "New job",
      placeholder: "Enter job address…",
      value: () => "",
      set: () => {},
      suggestions: () => [],
      explanation: "",
    };
    const open = { ...state, row: field, editing: true, list: "chosen" as const };
    expect(setupFooter(open, actions).rest[0]?.desc).toBe(" choose");
    expect(setupFooter({ ...open, row: { ...field, listFirst: true } }, actions).rest[0]?.desc).toBe(" confirm");
    expect(setupFooter({ ...open, list: "open" }, actions).rest[0]?.desc).toBe(" confirm");
    const keys = (list: "closed" | "none" | "empty") =>
      setupFooter({ ...open, list }, actions).rest.map(h => h.key + h.desc);
    expect(keys("closed")).toEqual(["enter confirm", "↓ open list", "esc cancel"]);
    expect(keys("none")).toEqual(["enter confirm", "esc cancel"]);
    // Its server's line alone (a failure): nothing for ↑/↓ to move to.
    expect(keys("empty")).toEqual(["enter confirm", "esc close list"]);
  });

  test("the banner keeps its lines whatever it says, and names what is wrong with a refused value", () => {
    const base = {
      firstRun: false,
      step: "provider:jenkins",
      row: toggle,
      selectable: [toggle, entry],
      editing: false,
      typed: "",
      refused: false,
      chosen: null,
      leaving: null,
      copied: "",
      saveFailed: false,
      changes: 0,
      needs: 0,
      lines: 3,
    } as const;
    const shown = setupBanner(base);
    expect(shown.title).toBe("Enabled");
    expect(shown.message.split("\n")).toHaveLength(3);
    const field: SelectableRow = {
      kind: "text",
      label: "New job",
      placeholder: "Enter job address…",
      value: () => "",
      set: () => {},
      suggestions: () => [],
      explanation: "A job's address.",
    };
    expect(setupBanner({ ...base, row: field, editing: true, refused: true, typed: "https://ci/job/a/" }).title).toBe(
      "Already listed",
    );
    expect(setupBanner({ ...base, row: field, editing: true, refused: true, typed: "x" }).title).toBe(
      "Not a valid job address",
    );
    expect(setupBanner({ ...base, leaving: "q" }).title).toBe("Quit without saving?");
  });
});
