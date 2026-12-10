import { describe, expect, spyOn, test } from "bun:test";
import { computeDisplacedIndex, countHighlightedBelow, findHighlightedIndex } from "../src/core/navigation";
import { pause } from "../src/testing/wait";
import { NAV_REPEAT_MIN_MS } from "../src/tui/constants";
import { type CascadeState, type CascadeTarget, computeCascadeTarget } from "../src/tui/keyboard/cascade";
import { allowRepeatNav, thinRepeatNav } from "../src/tui/keyboard/repeat";
import { makeRow } from "./test-helpers";

const rows = ["a", "b", "c", "d", "e"].map(h => makeRow(h));
const setOf = (...hashes: string[]) => new Set(hashes);

describe("highlight navigation", () => {
  test.each([
    ["null hSet", null, 2, 1, 1, 2],
    ["empty hSet", setOf(), 2, 1, 1, 2],
    ["next forward", setOf("c", "e"), 0, 1, 1, 2],
    ["next backward", setOf("a", "c"), 4, -1, 1, 2],
    ["steps over count > 1", setOf("b", "d"), 0, 1, 2, 3],
    ["none in direction", setOf("a"), 1, 1, 1, 1],
    ["sentinel -1 finds first", setOf("c"), -1, 1, 1, 2],
    ["sentinel length finds last", setOf("b"), rows.length, -1, 1, 1],
    ["stops at count", setOf("a", "b", "c", "d", "e"), -1, 1, 3, 2],
    ["starts beyond highlighted from", setOf("a", "c"), 0, 1, 1, 2],
  ] as const)("findHighlightedIndex (%s)", (_l, hSet, from, dir, count, expected) => {
    expect(findHighlightedIndex(rows, hSet, from, dir, count)).toBe(expected);
  });

  test.each([
    ["null hSet", null, 0, 10, 0],
    ["strictly below from", setOf("c", "e"), 0, 10, 2],
    ["excludes from itself", setOf("a", "c"), 0, 10, 1],
    ["respects limit", setOf("b", "c", "d"), 0, 2, 2],
    ["from at last row", setOf("a", "b"), 4, 10, 0],
    ["none below from", setOf("a"), 1, 10, 0],
  ])("countHighlightedBelow (%s)", (_l, hSet, from, limit, expected) => {
    expect(countHighlightedBelow(rows, hSet, from, limit)).toBe(expected);
  });

  test.each([
    ["null hSet", null, 2, 2],
    ["empty hSet", setOf(), 2, 2],
    ["already highlighted", setOf("c"), 2, 2],
    ["jumps forward", setOf("d"), 1, 3],
    ["jumps backward", setOf("a"), 2, 0],
    ["tie prefers backward", setOf("a", "e"), 2, 0],
    ["picks closer", setOf("b", "e"), 2, 1],
    ["none anywhere", setOf("z"), 2, 2],
  ])("computeDisplacedIndex (%s)", (_l, hSet, curIdx, expected) => {
    expect(computeDisplacedIndex(rows, hSet, curIdx)).toBe(expected);
  });
});

describe("computeCascadeTarget", () => {
  const base: CascadeState = {
    commandBarMode: "idle",
    searchFocused: false,
    dialog: null,
    layoutMode: "normal",
    detailFocused: false,
    highlightSet: null,
    searchQuery: "",
    ancestrySet: null,
    pathFilter: null,
    viewingBranch: null,
    dashboard: false,
  };
  const graph = { highlightSet: setOf("a"), searchQuery: "fix", viewingBranch: "dev", searchFocused: true };

  test.each<[string, Partial<CascadeState>, CascadeTarget]>([
    ["nothing open", {}, null],
    ["dashboard ignores graph state", { ...graph, dashboard: true }, null],
    ["dashboard dialog", { ...graph, dashboard: true, dialog: "menu" }, "dialog"],
    ["dashboard command bar", { ...graph, dashboard: true, commandBarMode: "command" }, "command-bar"],
    ["graph search-focused", graph, "search-focused"],
    ["dashboard detail focused", { dashboard: true, detailFocused: true }, "detail-focused"],
    [
      "dashboard compact event dialog",
      { dashboard: true, detailFocused: true, dialog: "dashboard-event" },
      "detail-dialog",
    ],
    [
      "dashboard compact job-log steps back",
      { dashboard: true, detailFocused: true, dialog: "job-log", layoutMode: "compact" },
      "back-to-detail",
    ],
    [
      "dashboard filter with detail focused",
      { dashboard: true, dashboardFilter: "github fail", detailFocused: true },
      "detail-focused",
    ],
    ["dashboard filter clears", { dashboard: true, dashboardFilter: "github fail" }, "dashboard-filter"],
    [
      "dashboard search overrides filter",
      { dashboard: true, dashboardFilter: "github fail", commandBarMode: "search" },
      "command-bar",
    ],
    ["graph ignores dashboard filter", { dashboard: false, dashboardFilter: "github fail" }, null],
    ["command bar beats dialog", { commandBarMode: "command", dialog: "menu" }, "command-bar"],
    ["search bar beats detail focus", { commandBarMode: "search", detailFocused: true }, "command-bar"],
    ["path bar", { commandBarMode: "path" }, "command-bar"],
    ["detail dialog", { dialog: "detail" }, "detail-dialog"],
    ["menu dialog", { dialog: "menu" }, "dialog"],
    ["help dialog", { dialog: "help" }, "dialog"],
    ["theme dialog", { dialog: "theme" }, "dialog"],
    ["search focused", { searchFocused: true }, "search-focused"],
    ["detail focused", { detailFocused: true }, "detail-focused"],
    ["search highlight", { highlightSet: setOf("abc"), searchQuery: "fix" }, "search-highlight"],
    ["ancestry highlight", { highlightSet: setOf("abc"), ancestrySet: setOf("abc") }, "ancestry-highlight"],
    ["path highlight", { highlightSet: setOf("abc"), pathFilter: "src/" }, "path-highlight"],
    ["branch view", { viewingBranch: "feature/foo" }, "branch-view"],
  ])("%s → %p", (_l, overrides, expected) => expect(computeCascadeTarget({ ...base, ...overrides })).toBe(expected));

  test.each(["diff-blame", "job-log", "provider"])("%s opened from compact details steps back", dialog => {
    expect(computeCascadeTarget({ ...base, dialog, layoutMode: "compact", detailFocused: true })).toBe(
      "back-to-detail",
    );
    expect(computeCascadeTarget({ ...base, dialog, layoutMode: "normal", detailFocused: true })).toBe("dialog");
  });

  test("cascade priority order peels off one layer at a time", () => {
    const full: CascadeState = {
      commandBarMode: "command",
      searchFocused: true,
      dialog: "menu",
      layoutMode: "normal",
      detailFocused: true,
      highlightSet: setOf("x"),
      searchQuery: "foo",
      ancestrySet: setOf("x"),
      pathFilter: "src/",
      viewingBranch: "main",
    };
    expect(computeCascadeTarget(full)).toBe("command-bar");
    expect(computeCascadeTarget({ ...full, commandBarMode: "idle" })).toBe("dialog");
    expect(computeCascadeTarget({ ...full, commandBarMode: "idle", dialog: null })).toBe("search-focused");
    expect(computeCascadeTarget({ ...full, commandBarMode: "idle", dialog: null, searchFocused: false })).toBe(
      "detail-focused",
    );
    expect(
      computeCascadeTarget({
        ...full,
        commandBarMode: "idle",
        dialog: null,
        searchFocused: false,
        detailFocused: false,
      }),
    ).toBe("search-highlight");
  });
});

describe("allowRepeatNav", () => {
  test("tests allow every press by default; enabled thinning gates repeats even when wall clock freezes", async () => {
    expect([allowRepeatNav(), allowRepeatNav()]).toEqual([true, true]);
    const clock = spyOn(Date, "now").mockReturnValue(Date.now());
    thinRepeatNav(true);
    try {
      expect([allowRepeatNav(), allowRepeatNav()]).toEqual([true, false]);
      await pause(NAV_REPEAT_MIN_MS + 10);
      expect(allowRepeatNav()).toBe(true);
    } finally {
      clock.mockRestore();
      thinRepeatNav(false);
    }
  });
});
