import { expect, test } from "bun:test";
import { sonarChange } from "./change";

test("an arrow for the direction, and whether that is better: more coverage is, more issues or duplication isn't", () => {
  expect(sonarChange("coverage", 84.6, 80)).toEqual({ arrow: "▲", better: true });
  expect(sonarChange("coverage", 70, 80)).toEqual({ arrow: "▼", better: false });
  expect(sonarChange("count", 96, 100)).toEqual({ arrow: "▼", better: true });
  expect(sonarChange("count", 101, 100)).toEqual({ arrow: "▲", better: false });
  expect(sonarChange("duplication", 3.2, 3)).toEqual({ arrow: "▲", better: false });
});

test("a rating is better nearer A: its arrow points up then", () => {
  expect(sonarChange("rating", "A", "C")).toEqual({ arrow: "▲", better: true });
  expect(sonarChange("rating", "D", "B")).toEqual({ arrow: "▼", better: false });
});

test("unchanged, or nothing to compare with, is no change", () => {
  expect(sonarChange("coverage", 80, 80)).toBeNull();
  expect(sonarChange("rating", "A", "A")).toBeNull();
  expect(sonarChange("coverage", 80, null)).toBeNull();
  expect(sonarChange("count", undefined, 3)).toBeNull();
});
