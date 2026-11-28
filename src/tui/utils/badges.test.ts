import { describe, expect, test } from "bun:test";
import { wrapBadges } from "./badges";

describe("wrapBadges", () => {
  const names = ["alpha", "bravo", "charlie", "delta", "echo", "foxtrot"];
  test("as many badges on a line as fit (each its name + 2, one column between), the next on the line below", () => {
    // " alpha " 7 + 1 + " bravo " 7 = 15; + 1 + " charlie " 9 = 25 > 20.
    expect(wrapBadges(names, 20)).toEqual({
      lines: [
        ["alpha", "bravo"],
        ["charlie", "delta"],
        ["echo", "foxtrot"],
      ],
      width: 17,
    });
    expect(wrapBadges(names, 200)).toEqual({ lines: [names], width: 50 });
  });
  test("a badge wider than the room has a line of its own; none is no line", () => {
    expect(wrapBadges(["a-very-long-project-name", "b"], 10).lines).toEqual([["a-very-long-project-name"], ["b"]]);
    expect(wrapBadges([], 10)).toEqual({ lines: [], width: 0 });
  });
});
