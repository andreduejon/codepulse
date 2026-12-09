import { describe, expect, test } from "bun:test";
import { type DimOptions, dimGraphChars } from "../src/tui/graph/dim";
import type { GraphChar } from "../src/tui/graph/render";

const MUTED = "#666";
const A = "#fff";
const B = "#0f0";
const HIGHLIGHT_OFF = { highlightActive: false, highlightDimmed: false, nodeColumn: 0 } as const;

const dim = (
  chars: GraphChar[],
  opts: Omit<DimOptions, "highlightActive" | "highlightDimmed" | "nodeColumn">,
): GraphChar[] => dimGraphChars(chars, MUTED, { ...HIGHLIGHT_OFF, ...opts });

const gc = (char: string, color = A, bold = false): GraphChar => ({ char, color, bold });
const dimmed = (char: string): GraphChar => ({ char, color: MUTED, bold: false });

describe("dimGraphChars", () => {
  test("uncommitted → full dim always; ancestry inactive → unchanged; active with no bright sets → full dim", () => {
    const chars = [gc("█ "), gc("│ "), gc("─"), gc("╮ ")];
    expect(dim(chars, { isUncommitted: true, ancestryActive: true, brightColumns: new Set([0, 1]) })).toEqual(
      chars.map(c => dimmed(c.char)),
    );
    expect(dim(chars, { isUncommitted: false, ancestryActive: false })).toEqual(chars);
    expect(dim([gc("█ "), gc("│ ")], { isUncommitted: false, ancestryActive: true })).toEqual([
      dimmed("█ "),
      dimmed("│ "),
    ]);
  });

  test.each<[string, GraphChar[], { v?: number[]; h?: number[]; turn?: number }, GraphChar[]]>([
    ["vertical bright │ stays bright", [gc("█ "), gc("│ ")], { v: [1] }, [dimmed("█ "), gc("│ ")]],
    ["vertical bright █ stays bright", [gc("█ ")], { v: [0] }, [gc("█ ")]],
    ["vertical bright leaves ─ dimmed", [gc("─"), gc("─")], { v: [0] }, [dimmed("─"), dimmed("─")]],
    ["horizontal bright ─ stays bright", [gc("│ "), gc("─"), gc("─")], { h: [1] }, [dimmed("│ "), gc("─"), gc("─")]],
    ["horizontal bright ╮ stays bright", [gc("█ "), gc("─"), gc("╮ ")], { h: [1] }, [dimmed("█ "), gc("─"), gc("╮ ")]],
    ["horizontal bright ╰ stays bright", [gc("╰"), gc("─")], { h: [0] }, [gc("╰"), gc("─")]],
    ["│ at horizontal-bright col stays dimmed", [gc("│ ")], { h: [0] }, [dimmed("│ ")]],
    [
      "┼ → ─ when only horizontal bright",
      [gc("█ "), gc("─"), gc("┼"), gc("─")],
      { h: [1] },
      [dimmed("█ "), gc("─"), gc("─"), dimmed("─")],
    ],
    ["┼ → ─ uses adjacent ─ color", [gc("┼", A), gc("─", B)], { h: [0] }, [gc("─", B), gc("─", B)]],
    [
      "┼ → │ when vertical bright, ─ dimmed",
      [gc("┼"), gc("─"), gc("─ ")],
      { v: [0] },
      [gc("│", A, true), dimmed("─"), dimmed("─ ")],
    ],
    ["┼ dimmed when neither bright", [gc("┼"), gc("─")], { v: [1], h: [1] }, [dimmed("┼"), dimmed("─")]],
    [
      "┼ → │ when both vertical & horizontal bright",
      [gc("┼"), gc("─")],
      { v: [0], h: [0] },
      [gc("│", A, true), gc("─")],
    ],
    ["┼ (2-char) → ─  when horizontal bright", [gc("┼ "), gc("─ ")], { h: [0, 1] }, [gc("─ "), gc("─ ")]],
    [
      "├ → │ when vertical bright, ─ dimmed",
      [gc("├"), gc("─"), gc("╮ ")],
      { v: [0] },
      [gc("│", A, true), dimmed("─"), dimmed("╮ ")],
    ],
    [
      "├ → │ when vertical bright, ─ stays bright when horizontal bright",
      [gc("├", A), gc("─", B), gc("╮ ")],
      { v: [0], h: [0, 1] },
      [gc("│", A, true), gc("─", B), gc("╮ ")],
    ],
    [
      "├ → ─ using adjacent color when only horizontal bright",
      [gc("├", A), gc("─", B), gc("╮ ")],
      { h: [0, 1] },
      [gc("─", B), gc("─", B), gc("╮ ")],
    ],
    ["┤ → │  when vertical bright", [gc("──"), gc("┤ ")], { v: [1] }, [dimmed("──"), gc("│ ", A, true)]],
    ["┬ → │ when vertical bright", [gc("┬"), gc("─")], { v: [0] }, [gc("│", A, true), dimmed("─")]],
    ["┴ → │ when vertical bright", [gc("┴"), gc("─")], { v: [0] }, [gc("│", A, true), dimmed("─")]],
    [
      "┴ → ─ using adjacent color when only horizontal bright",
      [gc("──"), gc("┴", A), gc("─", B)],
      { h: [1] },
      [dimmed("──"), gc("─", B), gc("─", B)],
    ],
    [
      "combined vertical + horizontal brightening",
      [gc("│ "), gc("─"), gc("╮ ")],
      { v: [0], h: [1] },
      [gc("│ "), gc("─"), gc("╮ ")],
    ],
    [
      "mixed 1-char and 2-char column tracking",
      [gc("│ ", A), gc("─", B), gc("─", B), gc("│ ", A)],
      { v: [2], h: [1] },
      [dimmed("│ "), gc("─", B), gc("─", B), gc("│ ", A)],
    ],
    ["bold preserved on bright char", [gc("█ ", A, true)], { v: [0] }, [gc("█ ", A, true)]],
    ["bold cleared on dimmed char", [gc("│ ", A, true)], {}, [dimmed("│ ")]],
  ])("%s", (_label, chars, opts, expected) => {
    expect(
      dim(chars, {
        isUncommitted: false,
        ancestryActive: true,
        ...(opts.v ? { brightColumns: new Set(opts.v) } : {}),
        ...(opts.h ? { brightHorizontal: new Set(opts.h) } : {}),
        ...(opts.turn !== undefined ? { pathTurnColumn: opts.turn } : {}),
      }),
    ).toEqual(expected);
  });

  test("path turning down draws ╭ from right or ╮ from left in column color", () => {
    const right = dim([gc("├", A), gc("─", B), gc("┼", A), gc("─", B), gc("╯ ", B)], {
      isUncommitted: false,
      ancestryActive: true,
      brightColumns: new Set([0]),
      brightHorizontal: new Set([0, 1, 2]),
      pathTurnColumn: 0,
    });
    expect(right.map(c => c.char).join("")).toBe("╭───╯ ");
    expect(right[0]).toEqual({ char: "╭", color: A, bold: true });

    const left = dim([gc("╰", B), gc("─", B), gc("┤ ", A)], {
      isUncommitted: false,
      ancestryActive: true,
      brightColumns: new Set([1]),
      brightHorizontal: new Set([0, 1]),
      pathTurnColumn: 1,
    });
    expect(left.map(c => c.char).join("")).toBe("╰─╮ ");
  });
});
