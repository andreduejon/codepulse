import { expect, test } from "bun:test";
import { cellWidth } from "./terminal-text";
import { wrapWords } from "./wrap-words";

test("text is cut into lines at spaces, a word longer than a line split", () => {
  expect(wrapWords("short", 60)).toEqual(["short"]);
  expect(wrapWords("one two three four", 9)).toEqual(["one two", "three", "four"]);
  expect(wrapWords("abcdefghij", 4)).toEqual(["abcd", "efgh", "ij"]);
});

test("lines are measured in terminal columns: a wide character takes two", () => {
  const cjk = "修复支付重试的退避策略并在网关超时时记录每次尝试的详细原因以便排查问题";
  const lines = wrapWords(cjk, 20);
  expect(lines.join("")).toBe(cjk);
  for (const line of lines) expect(cellWidth(line)).toBeLessThanOrEqual(20);
  expect(wrapWords("合并 发布分支 到 主分支", 8).every(line => cellWidth(line) <= 8)).toBe(true);
});

test("a long word is split between whole characters: an emoji is never cut in half", () => {
  const word = `${"x".repeat(5)}😀${"y".repeat(5)}`;
  const lines = wrapWords(word, 6);
  expect(lines.join("")).toBe(word);
  for (const line of lines) expect(line.isWellFormed()).toBe(true);
});

test("the text's own line breaks stay", () => {
  expect(wrapWords("first line\nsecond", 60)).toEqual(["first line", "second"]);
});

test("a tab takes spaces, and an indented line keeps its indent when it wraps, as a short one does", () => {
  expect(wrapWords("\tindented", 60)).toEqual(["    indented"]);
  expect(wrapWords("  one two three four", 11)).toEqual(["  one two", "  three", "  four"]);
});
