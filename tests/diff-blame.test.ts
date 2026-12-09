import { describe, expect, test } from "bun:test";
import { parseBlameOutput, parseUnifiedDiff } from "../src/adapters/git/repo";
import type { DiffHunk } from "../src/core/git/types";
import {
  buildDisplayLines,
  buildFileDisplayLines,
  buildGutter,
  buildRowOffsets,
  computeDiffStats,
  type DisplayLineKind,
  diffLineBg,
  diffLineColor,
  diffLinePrefix,
  expandWithContinuations,
  findLineAtRow,
  formatHunkHeader,
  gutterWidth,
  padLineNo,
} from "../src/tui/components/dialogs/diff-utils";

const hunk = (
  oldStart: number,
  oldCount: number,
  newStart: number,
  newCount: number,
  lines: DiffHunk["lines"],
  header = `@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`,
): DiffHunk => ({ oldStart, oldCount, newStart, newCount, header, lines });

describe("parseUnifiedDiff", () => {
  test("parses single-hunk, add/delete, multi-hunk, implicit count=1, new/deleted files, and no-newline markers", () => {
    const simple = parseUnifiedDiff(
      `diff --git a/src/app.ts b/src/app.ts\nindex abc1234..def5678 100644\n--- a/src/app.ts\n+++ b/src/app.ts\n@@ -10,6 +10,7 @@ function main() {\n   const a = 1;\n   const b = 2;\n+  const c = 3;\n   return a + b;\n }\n \n`,
      "src/app.ts",
    );
    expect(simple).toMatchObject({ filePath: "src/app.ts", isBinary: false });
    expect(simple.truncated).toBeUndefined();
    expect(simple.hunks).toHaveLength(1);
    expect(simple.hunks[0]).toMatchObject({ oldStart: 10, oldCount: 6, newStart: 10, newCount: 7 });
    expect(simple.hunks[0].header).toContain("@@ -10,6 +10,7 @@");
    expect(simple.hunks[0].lines.filter(l => l.type === "add")).toEqual([
      { type: "add", content: "  const c = 3;", newLineNo: 12 },
    ]);
    expect(simple.hunks[0].lines.filter(l => l.type === "context")[0]).toEqual({
      type: "context",
      content: "  const a = 1;",
      oldLineNo: 10,
      newLineNo: 10,
    });

    const multi = parseUnifiedDiff(
      `diff --git a/file.txt b/file.txt\n--- a/file.txt\n+++ b/file.txt\n@@ -1,3 +1,4 @@\n line1\n+added\n line2\n line3\n@@ -10,3 +11,4 @@ function foo() {\n line10\n+another\n line11\n line12\n`,
      "file.txt",
    );
    expect(multi.hunks.map(h => [h.oldStart, h.newStart, h.lines.filter(l => l.type === "add").length])).toEqual([
      [1, 1, 1],
      [10, 11, 1],
    ]);

    const implicit = parseUnifiedDiff(
      `diff --git a/new.txt b/new.txt\n--- /dev/null\n+++ b/new.txt\n@@ -0,0 +1 @@\n+single line\n`,
      "new.txt",
    );
    expect(implicit.hunks[0]).toMatchObject({
      oldStart: 0,
      oldCount: 0,
      newStart: 1,
      newCount: 1,
      lines: [{ type: "add", content: "single line", newLineNo: 1 }],
    });

    const noNewline = parseUnifiedDiff(
      `diff --git a/file.txt b/file.txt\n--- a/file.txt\n+++ b/file.txt\n@@ -1,2 +1,2 @@\n line1\n-old\n\\ No newline at end of file\n+new\n\\ No newline at end of file\n`,
      "file.txt",
    );
    expect(noNewline.hunks[0].lines.map(l => l.type)).toEqual(["context", "delete", "add"]);

    const added = parseUnifiedDiff(
      `diff --git a/new.txt b/new.txt\nnew file mode 100644\n--- /dev/null\n+++ b/new.txt\n@@ -0,0 +1,3 @@\n+line1\n+line2\n+line3\n`,
      "new.txt",
    );
    expect(added.hunks[0]).toMatchObject({ oldStart: 0, oldCount: 0, newStart: 1, newCount: 3 });
    expect(added.hunks[0].lines.every(l => l.type === "add")).toBe(true);

    const deleted = parseUnifiedDiff(
      `diff --git a/old.txt b/old.txt\ndeleted file mode 100644\n--- a/old.txt\n+++ /dev/null\n@@ -1,3 +0,0 @@\n-line1\n-line2\n-line3\n`,
      "old.txt",
    );
    expect(deleted.hunks[0]).toMatchObject({ oldStart: 1, oldCount: 3, newStart: 0, newCount: 0 });
    expect(deleted.hunks[0].lines.every(l => l.type === "delete")).toBe(true);
  });

  test("correctly tracks line numbers across add/delete sequences", () => {
    const result = parseUnifiedDiff(
      `diff --git a/file.txt b/file.txt\n--- a/file.txt\n+++ b/file.txt\n@@ -5,7 +5,8 @@ header\n ctx1\n-del1\n-del2\n+add1\n+add2\n+add3\n ctx2\n ctx3\n`,
      "file.txt",
    );
    expect(result.hunks[0].lines.slice(0, 7)).toEqual([
      { type: "context", content: "ctx1", oldLineNo: 5, newLineNo: 5 },
      { type: "delete", content: "del1", oldLineNo: 6 },
      { type: "delete", content: "del2", oldLineNo: 7 },
      { type: "add", content: "add1", newLineNo: 6 },
      { type: "add", content: "add2", newLineNo: 7 },
      { type: "add", content: "add3", newLineNo: 8 },
      { type: "context", content: "ctx2", oldLineNo: 8, newLineNo: 9 },
    ]);
  });

  test("detects binary files, handles empty output, and truncates over 5000 lines", () => {
    expect(
      parseUnifiedDiff("diff --git a/i.png b/i.png\nBinary files a/i.png and b/i.png differ\n", "i.png"),
    ).toMatchObject({ isBinary: true, hunks: [] });
    expect(parseUnifiedDiff("", "empty.txt")).toMatchObject({ filePath: "empty.txt", isBinary: false, hunks: [] });
    const big = parseUnifiedDiff(
      `diff --git a/b.txt b/b.txt\n--- a/b.txt\n+++ b/b.txt\n@@ -0,0 +1,6000 @@\n${Array.from({ length: 6000 }, (_, i) => `+line${i + 1}`).join("\n")}\n`,
      "b.txt",
    );
    expect(big.hunks.flatMap(h => h.lines)).toHaveLength(5000);
    expect(big.truncated).toBe(true);
  });
});

describe("buildFileDisplayLines & buildDisplayLines", () => {
  test("maps full file lines and overlays diff styling between hunks", () => {
    expect(buildFileDisplayLines({ filePath: "f.ts", lines: ["one", "two"], isBinary: false })).toEqual([
      { kind: "spacer", content: "" },
      { kind: "context", content: "one", newLineNo: 1 },
      { kind: "context", content: "two", newLineNo: 2 },
      { kind: "spacer", content: "" },
    ]);
    expect(
      buildFileDisplayLines(
        { filePath: "f.ts", lines: ["before", "same", "new", "after"], isBinary: false },
        {
          filePath: "f.ts",
          isBinary: false,
          hunks: [
            hunk(2, 2, 2, 2, [
              { type: "context", content: "same", oldLineNo: 2, newLineNo: 2 },
              { type: "delete", content: "old", oldLineNo: 3 },
              { type: "add", content: "new", newLineNo: 3 },
            ]),
          ],
        },
      ),
    ).toEqual([
      { kind: "spacer", content: "" },
      { kind: "context", content: "before", newLineNo: 1 },
      { kind: "context", content: "same", oldLineNo: 2, newLineNo: 2 },
      { kind: "delete", content: "old", oldLineNo: 3, newLineNo: undefined },
      { kind: "add", content: "new", oldLineNo: undefined, newLineNo: 3 },
      { kind: "context", content: "after", newLineNo: 4 },
      { kind: "spacer", content: "" },
    ]);
  });

  test("buildDisplayLines handles empty, single-hunk, and multi-hunk diffs", () => {
    expect(buildDisplayLines({ filePath: "f.ts", hunks: [], isBinary: false })).toEqual([]);
    const single = buildDisplayLines({
      filePath: "f.ts",
      isBinary: false,
      hunks: [
        hunk(1, 2, 1, 3, [
          { type: "context", content: "ctx", oldLineNo: 1, newLineNo: 1 },
          { type: "add", content: "new", newLineNo: 2 },
          { type: "context", content: "ctx2", oldLineNo: 2, newLineNo: 3 },
        ]),
      ],
    });
    expect(single.map(l => l.kind)).toEqual(["spacer", "hunk-header", "context", "add", "context", "spacer"]);
    expect(single[1].content).toBe("@@ -1,2 +1,3 @@");
    expect(single[2]).toMatchObject({ content: "ctx", oldLineNo: 1, newLineNo: 1 });
    expect(single[3]).toMatchObject({ content: "new", newLineNo: 2 });

    const two = buildDisplayLines({
      filePath: "f.ts",
      isBinary: false,
      hunks: [
        hunk(1, 1, 1, 1, [{ type: "delete", content: "old", oldLineNo: 1 }]),
        hunk(10, 1, 10, 1, [{ type: "add", content: "new", newLineNo: 10 }]),
      ],
    });
    expect(two.map(l => l.kind)).toEqual(["spacer", "hunk-header", "delete", "spacer", "hunk-header", "add", "spacer"]);
  });
});

describe("parseBlameOutput", () => {
  test("parses single/multiple commits, tabs, empty content, and empty output", () => {
    const single = parseBlameOutput(
      `abc123456789012345678901234567890123abc0 1 1 3\nauthor Alice\nauthor-mail <alice@example.com>\nauthor-time 1700000000\nauthor-tz +0000\ncommitter Alice\ncommitter-mail <alice@example.com>\ncommitter-time 1700000000\ncommitter-tz +0000\nsummary Initial commit\nfilename file.txt\n\tline one content\nabc123456789012345678901234567890123abc0 2 2\n\tline two content\nabc123456789012345678901234567890123abc0 3 3\n\tline three content\n`,
    );
    expect(single).toHaveLength(3);
    expect(single[0]).toMatchObject({
      commitHash: "abc123456789012345678901234567890123abc0",
      shortHash: "abc1234",
      author: "Alice",
      lineNo: 1,
      content: "line one content",
    });
    expect(single.slice(1).map(r => [r.lineNo, r.content])).toEqual([
      [2, "line two content"],
      [3, "line three content"],
    ]);

    const multi = parseBlameOutput(
      `${"a".repeat(40)} 1 1 1\nauthor Alice\nfilename f\n\tfirst\n${"b".repeat(40)} 2 2 2\nauthor Bob\nfilename f\n\tsecond\n${"b".repeat(40)} 3 3\n\tthird\n`,
    );
    expect(multi.map(r => [r.commitHash[0], r.lineNo])).toEqual([
      ["a", 1],
      ["b", 2],
      ["b", 3],
    ]);
    expect([multi[0].author, multi[1].author]).toEqual(["Alice", "Bob"]);
    expect(parseBlameOutput("")).toEqual([]);
    expect(parseBlameOutput("  \n  ")).toEqual([]);
    expect(
      parseBlameOutput(`${"a".repeat(40)} 1 1 1\nauthor Dev\nfilename m.ts\n\t\tindented with tab\n`)[0].content,
    ).toBe("\tindented with tab");
    expect(parseBlameOutput(`${"a".repeat(40)} 1 1 1\nauthor Dev\nfilename f\n\t\n`)[0].content).toBe("");
  });
});

test.each([
  ["standard hunk", "@@ -5,6 +12,8 @@", "Lines 5–10 → 12–19"],
  ["with function context", "@@ -10,6 +10,7 @@ function main() {", "Lines 10–15 → 10–16 · function main() {"],
  ["count of 1", "@@ -3,1 +3,1 @@", "Lines 3 → 3"],
  ["implicit count of 1", "@@ -3 +3 @@", "Lines 3 → 3"],
  ["count of 0", "@@ -5,0 +5,2 @@", "Lines (none) → 5–6"],
  ["unparseable", "not a hunk header", "not a hunk header"],
])("formatHunkHeader(%s)", (_l, header, expected) => expect(formatHunkHeader(header)).toBe(expected));

const dl = (kind: DisplayLineKind) => ({ kind });

describe("buildRowOffsets & findLineAtRow", () => {
  test.each([
    ["empty", [], [0]],
    ["regular lines", [dl("context"), dl("add"), dl("delete"), dl("hunk-header")], [0, 1, 2, 3, 4]],
    ["with spacer", [dl("context"), dl("spacer"), dl("add")], [0, 1, 2, 3]],
    ["multiple spacers", [dl("spacer"), dl("spacer")], [0, 1, 2]],
    ["5 lines", [dl("context"), dl("spacer"), dl("context"), dl("spacer"), dl("context")], [0, 1, 2, 3, 4, 5]],
  ])("buildRowOffsets(%s)", (_l, lines, expected) => expect(buildRowOffsets(lines)).toEqual(expected));

  test("findLineAtRow handles boundaries, clamping, single line, and large arrays", () => {
    const offsets = buildRowOffsets([dl("context"), dl("spacer"), dl("add")]);
    expect([0, 1, 2, 10].map(r => findLineAtRow(offsets, r))).toEqual([0, 1, 2, 2]);
    expect(findLineAtRow(buildRowOffsets([dl("add")]), 0)).toBe(0);
    const large = buildRowOffsets(Array.from({ length: 1000 }, (_, i) => dl(i % 10 === 0 ? "spacer" : "context")));
    expect(large.at(-1)).toBe(1000);
    expect([0, 1, 999].map(r => findLineAtRow(large, r))).toEqual([0, 1, 999]);
  });
});

test.each([
  [
    "single hunk",
    [
      hunk(1, 3, 1, 4, [
        { type: "context", content: "a" },
        { type: "delete", content: "b" },
        { type: "add", content: "b2" },
        { type: "add", content: "b3" },
        { type: "context", content: "c" },
      ]),
    ],
    { additions: 2, deletions: 1 },
  ],
  [
    "multiple hunks",
    [
      hunk(1, 1, 1, 2, [
        { type: "add", content: "n" },
        { type: "context", content: "x" },
      ]),
      hunk(10, 2, 11, 1, [
        { type: "delete", content: "o1" },
        { type: "delete", content: "o2" },
      ]),
    ],
    { additions: 1, deletions: 2 },
  ],
  ["empty", [], { additions: 0, deletions: 0 }],
  [
    "context only",
    [
      hunk(1, 2, 1, 2, [
        { type: "context", content: "a" },
        { type: "context", content: "b" },
      ]),
    ],
    { additions: 0, deletions: 0 },
  ],
  [
    "pure addition",
    [
      hunk(0, 0, 1, 3, [
        { type: "add", content: "1" },
        { type: "add", content: "2" },
        { type: "add", content: "3" },
      ]),
    ],
    { additions: 3, deletions: 0 },
  ],
  [
    "pure deletion",
    [
      hunk(1, 2, 0, 0, [
        { type: "delete", content: "1" },
        { type: "delete", content: "2" },
      ]),
    ],
    { additions: 0, deletions: 2 },
  ],
])("computeDiffStats(%s)", (_l, hunks, expected) => expect(computeDiffStats(hunks)).toEqual(expected));

describe("expandWithContinuations", () => {
  const line = (kind: DisplayLineKind, content: string) => ({ kind, content });
  test.each([
    ["empty", [line("context", "")], 10, [["context", ""]]],
    ["shorter", [line("add", "short")], 10, [["add", "short"]]],
    ["exact fit", [line("delete", "1234567890")], 10, [["delete", "1234567890"]]],
    [
      "1 char over",
      [line("context", "12345678901")],
      10,
      [
        ["context", "1234567890"],
        ["continuation", "1"],
      ],
    ],
    [
      "3 rows",
      [line("add", "abcdefghijklmnopqrstu")],
      7,
      [
        ["add", "abcdefg"],
        ["continuation", "hijklmn"],
        ["continuation", "opqrstu"],
      ],
    ],
    [
      "hunk-header never wraps",
      [line("hunk-header", "@@ -1,100 +1,200 @@ ".padEnd(200, "x"))],
      10,
      [["hunk-header", "@@ -1,100 +1,200 @@ ".padEnd(200, "x")]],
    ],
    ["spacer never wraps", [line("spacer", "x".repeat(100))], 10, [["spacer", "x".repeat(100)]]],
  ] as const)("%s", (_l, input, width, expected) => {
    const result = expandWithContinuations([...input], width);
    expect(result.map(r => [r.kind, r.content])).toEqual(expected.map(([k, c]) => [k, c]));
    if (result[1]?.kind === "continuation")
      expect((result[1] as { originalKind: DisplayLineKind }).originalKind).toBe(input[0].kind);
  });

  test("mixed lines produce expected kinds", () => {
    const result = expandWithContinuations(
      [
        line("hunk-header", "@@ -1,2 +1,2 @@"),
        line("context", "short"),
        line("add", "a".repeat(25)),
        line("delete", "b".repeat(10)),
      ],
      10,
    );
    expect(result.map(r => r.kind)).toEqual([
      "hunk-header",
      "context",
      "add",
      "continuation",
      "continuation",
      "delete",
    ]);
  });
});

describe("gutter & line style helpers", () => {
  test.each([
    [0, 1],
    [9, 1],
    [10, 2],
    [99, 2],
    [100, 3],
    [1000, 4],
  ])("gutterWidth(%p) → %p", (n, exp) => expect(gutterWidth(n)).toBe(exp));
  test.each([
    [5, 3, "  5"],
    [42, 2, "42"],
    [undefined, 4, "    "],
    [1, 1, "1"],
    [7, 0, "7"],
  ] as const)("padLineNo(%p, %p)", (n, w, exp) => expect(padLineNo(n, w)).toBe(exp));
  test.each([
    [{ oldLineNo: 3, newLineNo: 5 }, 2, 2, " 3  5"],
    [{ oldLineNo: 10, newLineNo: undefined }, 2, 2, "10   "],
    [{ oldLineNo: undefined, newLineNo: 10 }, 2, 2, "   10"],
    [{ oldLineNo: undefined, newLineNo: undefined }, 3, 3, "       "],
    [{ oldLineNo: 5, newLineNo: 123 }, 1, 3, "5 123"],
  ])("buildGutter(%o)", (l, ow, nw, exp) => expect(buildGutter(l, ow, nw)).toBe(exp));

  const mockColors = {
    diffAdded: "#00ff00",
    diffRemoved: "#ff0000",
    accent: "#8888ff",
    foreground: "#ffffff",
    diffAddedBg: "#002200",
    diffRemovedBg: "#220000",
  };
  test.each<[DisplayLineKind, string, string, string | undefined]>([
    ["add", "#00ff00", "+", "#002200"],
    ["delete", "#ff0000", "-", "#220000"],
    ["context", "#ffffff", " ", undefined],
    ["hunk-header", "#8888ff", "", undefined],
    ["spacer", "#ffffff", "", undefined],
    ["continuation", "#ffffff", "", undefined],
  ])("styles for %s", (kind, fg, prefix, bg) => {
    expect(diffLineColor(kind, mockColors)).toBe(fg);
    expect(diffLinePrefix(kind)).toBe(prefix);
    expect(diffLineBg(kind, mockColors)).toBe(bg);
  });
});
