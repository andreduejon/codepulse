import { describe, expect, test } from "bun:test";
import {
  buildDiffTitleParts,
  type DiffTitleParts,
  fitTitleSegments,
  getDialogTitleContentWidth,
  middleTruncate,
  splitPath,
  TITLE_SEP,
} from "../src/tui/components/dialogs/title-utils";

const partsWidth = (p: DiffTitleParts) =>
  [p.counter, p.source, p.dirPrefix + p.basename, p.mode].filter(Boolean).join(TITLE_SEP).length;

test("getDialogTitleContentWidth reserves title padding and close hint", () => {
  expect(getDialogTitleContentWidth(120)).toBe(102);
});

describe("splitPath & middleTruncate", () => {
  test.each([
    ["src/components/dialogs/diff-utils.ts", "src/components/dialogs/", "diff-utils.ts"],
    ["README.md", "", "README.md"],
    ["src/app.ts", "src/", "app.ts"],
    ["a/b/c/d/e/f.txt", "a/b/c/d/e/", "f.txt"],
  ])("splitPath(%s)", (path, dirPrefix, basename) => expect(splitPath(path)).toEqual({ dirPrefix, basename }));

  test.each([
    ["hello", 10, "hello"],
    ["hello", 5, "hello"],
    ["abcdefghij", 7, "abc\u2026hij"],
    ["abcdef", 1, "\u2026"],
    ["abcdef", 2, "\u2026f"],
    ["abcdef", 3, "a\u2026f"],
    ["abcdefgh", 6, "ab\u2026fgh"],
    ["", 5, ""],
  ])("middleTruncate(%j, %d) → %j", (input, maxLen, expected) => expect(middleTruncate(input, maxLen)).toBe(expected));
});

describe("buildDiffTitleParts", () => {
  test.each([
    [
      "wide dialog",
      "src/components/app.tsx",
      "abc1234",
      "[2/5]",
      "new only",
      160,
      0,
      { counter: "[2/5]", source: "abc1234", dirPrefix: "src/components/", basename: "app.tsx", mode: "new only" },
      143,
    ],
    [
      "exact boundary",
      "src/app.ts",
      "abc1234",
      "[1/2]",
      "new only",
      57,
      0,
      { counter: "[1/2]", source: "abc1234", dirPrefix: "src/", basename: "app.ts", mode: "new only" },
      39,
    ],
    [
      "single file",
      "src/app.ts",
      "abc1234",
      "",
      "new only",
      120,
      0,
      { counter: "", source: "abc1234", basename: "app.ts" },
      102,
    ],
    ["unified mode", "src/app.ts", "abc1234", "[1/3]", "", 120, 0, { counter: "[1/3]", mode: "" }, 102],
    ["rootless filename", "README.md", "abc1234", "", "", 120, 0, { dirPrefix: "", basename: "README.md" }, 102],
    [
      "tight dialog",
      "src/very-long-name-to-force-truncation.ts",
      "stash:abc1234",
      "[2/5]",
      "old only",
      60,
      0,
      { counter: "[2/5]" },
      43,
    ],
    [
      "tighter dialog",
      "some-really-long-filename-that-takes-up-space.ts",
      "stash:abc1234",
      "[3/10]",
      "old only",
      55,
      0,
      { counter: "[3/10]" },
      38,
    ],
    [
      "preserves counter on tiny dialog",
      "very-long-filename-that-will-definitely-need-truncation.ts",
      "abc1234",
      "[10/99]",
      "old only",
      40,
      0,
      { counter: "[10/99]" },
      23,
    ],
    ["reserves leading segment width", "src/app.ts", "abc1234", "[1/2]", "unified", 57, 7, {}, 32],
  ] as const)("%s", (_l, path, source, counter, mode, width, reserve, match, maxWidth) => {
    const result = buildDiffTitleParts(path, source, counter, mode, width, reserve || undefined);
    expect(result).toMatchObject(match);
    expect(partsWidth(result)).toBeLessThanOrEqual(maxWidth);
  });

  test("medium truncates dirPrefix; extreme middle-truncates basename", () => {
    const dir = "src/components/dialogs/very-long-directory-name/utils/helpers/";
    const med = buildDiffTitleParts(`${dir}diff-utils.ts`, "abc1234", "[2/5]", "new only", 80);
    expect(med).toMatchObject({ counter: "[2/5]", source: "abc1234", basename: "diff-utils.ts", mode: "new only" });
    expect(med.dirPrefix.length).toBeLessThan(dir.length);
    expect(partsWidth(med)).toBeLessThanOrEqual(63);

    const ext = buildDiffTitleParts(
      "an-extremely-long-file-name-that-cannot-possibly-fit-in-a-tiny-dialog.ts",
      "abc1234",
      "[1/2]",
      "new only",
      40,
    );
    expect(ext).toMatchObject({ counter: "[1/2]", source: "", dirPrefix: "", mode: "" });
    expect(ext.basename).toContain("\u2026");
    expect(ext.basename.length).toBeLessThanOrEqual(23);
    expect(partsWidth(ext)).toBeLessThanOrEqual(23);
  });
});

describe("fitTitleSegments", () => {
  const segments = [
    { text: "GitHub", drop: 2 },
    { text: "Release pipeline for every platform #42", drop: 3 },
    { text: "build-and-sign-macos-universal-binary", emphasis: true, primary: true },
    { text: "issues only", drop: 1 },
  ];
  test("keeps every segment when fitting, drops in order and shrinks primary on narrow dialogs", () => {
    expect(fitTitleSegments(segments, 200).map(s => s.text)).toEqual(segments.map(s => s.text));
    const fitted = fitTitleSegments(segments, 72);
    const width = fitted.reduce((sum, s) => sum + s.text.length, 0) + (fitted.length - 1) * 3;
    expect(width).toBeLessThanOrEqual(getDialogTitleContentWidth(72));
    expect(fitted.map(s => s.text)).not.toContain("issues only");
    expect(fitted.some(s => s.primary)).toBe(true);
  });
});
