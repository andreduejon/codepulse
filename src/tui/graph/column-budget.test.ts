import { expect, test } from "bun:test";
import type { GraphBadge } from "../../core/provider-model";
import { COMPACT_THRESHOLD_WIDTH, HASH_COL_WIDTH } from "../constants";
import {
  budgetedColumnWidths,
  GIT_WIDTHS,
  type GraphColumnWidths,
  graphDimensions,
  graphPanelWidth,
  refsRoom,
  rowTextRoom,
} from "./column-budget";

const columns = (base: GraphColumnWidths, wanted: GraphColumnWidths) => ({
  widths: (badges: ReadonlyMap<string, GraphBadge>) => (badges.size === 0 ? base : wanted),
});
const someBadges = new Map([["a", {} as GraphBadge]]);

test("the graph's width: two columns a lane and one more, a mark column each side while it scrolls", () => {
  expect(graphDimensions(4, 12)).toEqual({ effectiveGraphColumns: 4, viewportActive: false, graphWidth: 9 });
  expect(graphDimensions(20, 12)).toEqual({ effectiveGraphColumns: 12, viewportActive: true, graphWidth: 29 });
  expect(graphDimensions(1, 12).graphWidth).toBe(6);
});

test("the panel loses the sidebar only in the wide layout", () => {
  expect(graphPanelWidth(COMPACT_THRESHOLD_WIDTH - 1)).toBe(COMPACT_THRESHOLD_WIDTH - 5);
  expect(graphPanelWidth(300)).toBe(300 - 75 - 4);
  expect(rowTextRoom(300, 9)).toBe(graphPanelWidth(300) - 9 - HASH_COL_WIDTH - 3);
});

test("no columns below 90, Git's without a provider, a provider's grown to fit while the subject keeps its room", () => {
  const provider = columns({ first: 10, second: 10 }, { first: 30, second: 20 });
  expect(budgetedColumnWidths(provider, someBadges, 80, 9, true)).toEqual({ first: 0, second: 0 });
  expect(budgetedColumnWidths(null, someBadges, 300, 9, false)).toBe(GIT_WIDTHS);
  // Room enough: as wide as the chips want.
  expect(budgetedColumnWidths(provider, someBadges, 300, 9, false)).toEqual({ first: 30, second: 20 });
  // Short of room: the first gives up what it can, down to its base, then the second.
  const room = rowTextRoom(100, 9) - 20 - 16;
  expect(room).toBeLessThan(50);
  expect(room).toBeGreaterThan(30);
  expect(budgetedColumnWidths(provider, someBadges, 100, 9, false)).toEqual({ first: 30 - (50 - room), second: 20 });
  // No room at all: never below the base widths.
  expect(budgetedColumnWidths(provider, someBadges, 90, 40, false)).toEqual({ first: 10, second: 10 });
});

test("the ref badges get what the subject leaves of the Description: it keeps half, and 20 at least", () => {
  const description = rowTextRoom(300, 9) - GIT_WIDTHS.first - GIT_WIDTHS.second;
  expect(refsRoom(300, 9, GIT_WIDTHS)).toBe(description - Math.ceil(description / 2));
  const tight = { first: rowTextRoom(120, 9) - 30, second: 0 };
  expect(refsRoom(120, 9, tight)).toBe(30 - 20);
});
