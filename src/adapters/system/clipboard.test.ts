import { describe, expect, test } from "bun:test";
import { clipInput } from "./clipboard";

describe("clipInput", () => {
  test("gives clip.exe UTF-16LE after a byte order mark, so it reads Unicode whatever the code page", () => {
    const text = "Größe … ✓ → 🚀";
    const bytes = clipInput(text);
    expect([...bytes.slice(0, 2)]).toEqual([0xff, 0xfe]);
    expect(new TextDecoder("utf-16le").decode(bytes.slice(2))).toBe(text);
  });

  test("an empty text is the byte order mark alone", () => {
    expect([...clipInput("")]).toEqual([0xff, 0xfe]);
  });
});
