import { describe, expect, test } from "bun:test";
import { parseLogLines } from "../providers/shared/job-log-dialog";
import {
  cellWidth,
  middleTruncateCells,
  scrolledCells,
  sliceCells,
  stripTerminalControls,
  truncateCells,
  truncatePieces,
} from "./terminal-text";

test.each([
  ["SGR colors", "\x1b[36;1mnpm test\x1b[0m", "npm test"],
  ["OSC title and clipboard writes", "a\x1b]0;PWNED\x07b\x1b]52;c;aGk=\x1b\\c", "abc"],
  ["unterminated OSC", "ok\x1b]8;;https://x", "ok"],
  ["terminal reset and charset escapes", "\x1bcA\x1b(BB", "AB"],
  ["bell, CR, and DEL; tabs kept", "x\x07\ty\r\x7f", "x\ty"],
  ["C1 CSI, OSC and DCS; accented letters kept", "\x9b31mrot\x9b0m \x9d0;PWNED\x9cé\x90\x85", "rot é"],
])("stripTerminalControls removes %s", (_name, input, expected) => {
  expect(stripTerminalControls(input)).toBe(expected);
});

test("log lines are classified after removing color codes", () => {
  expect(parseLogLines("2024-01-01T00:00:00.0000000Z \x1b[31m##[error]boom\x1b[0m")).toEqual([
    { kind: "error", text: "boom", lineNo: 1 },
  ]);
});

describe("terminal cell helpers", () => {
  test("measure wide characters as two columns", () => {
    expect(cellWidth("abc")).toBe(3);
    expect(cellWidth("界界")).toBe(4);
  });
  test("slice and truncate by columns at whole characters", () => {
    expect(sliceCells("界界END", 2, 3)).toBe("界E");
    expect(sliceCells("界界END", 1, 3)).toBe("界");
    expect(truncateCells("界界界END", 5)).toBe("界界…");
    expect(truncateCells("short", 10)).toBe("short");
  });
});

test("pieces in their own colors are cut together at the end, the last kept piece ending in …", () => {
  const pieces = [{ text: "scan · 4" }, { text: " · " }, { text: "1 critical", fg: "red" }];
  expect(truncatePieces(pieces, 40)).toEqual(pieces);
  expect(truncatePieces(pieces, 16)).toEqual([{ text: "scan · 4" }, { text: " · " }, { text: "1 cr…", fg: "red" }]);
  expect(truncatePieces(pieces, 9)).toEqual([{ text: "scan · 4" }, { text: "…" }]);
  expect(truncatePieces(pieces, 0)).toEqual([]);
});

test("a scrolling text ends in … at rest at its start, and shows its columns as it scrolls", () => {
  expect(scrolledCells("feature/payments-retry", 0, 10)).toBe("feature/p…");
  expect(scrolledCells("feature/payments-retry", 3, 10)).toBe("ture/payme");
  expect(scrolledCells("short", 0, 10)).toBe("short");
});

test("a path cut in its middle keeps its start and its file, wide characters counted as the terminal draws them", () => {
  expect(middleTruncateCells("/short/path", 20)).toBe("/short/path");
  expect(middleTruncateCells("/private/var/folders/cache.sqlite", 21)).toBe("/private/v…che.sqlite");
  // 30 columns: each of these characters takes two.
  const wide = "/資料庫/專案/設定/cache.sqlite";
  expect(cellWidth(wide)).toBe(30);
  const cut = middleTruncateCells(wide, 24);
  expect(cellWidth(cut)).toBeLessThanOrEqual(24);
  expect(cut).toContain("…");
  expect(cut).toEndWith("cache.sqlite");
});
