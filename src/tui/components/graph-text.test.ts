import { expect, test } from "bun:test";
import { TextAttributes } from "@opentui/core";
import { graphCharsToContent } from "./graph-text";

test("neighbours of one colour and weight are one chunk, and the cells stay the same", () => {
  const { chunks } = graphCharsToContent([
    { char: "│", color: "#111111" },
    { char: " ", color: "#111111" },
    { char: "█", color: "#111111", bold: true },
    { char: "─", color: "#222222" },
    { char: "╮", color: "#222222" },
    { char: " ", color: "#111111" },
  ]);
  expect(chunks.map(chunk => chunk.text)).toEqual(["│ ", "█", "─╮", " "]);
  expect(chunks.map(chunk => chunk.attributes)).toEqual([0, TextAttributes.BOLD, 0, 0]);
  const [first, bold, other, last] = chunks.map(chunk => chunk.fg);
  expect(bold).toBe(first);
  expect(last).toBe(first);
  expect(other).not.toBe(first);
});
