import { expect, test } from "bun:test";
import { tallDialogHeight } from "./constants";

test("a tall dialog never gets shorter as the terminal gets taller", () => {
  const details = (height: number) => tallDialogHeight(height, height - 8);
  expect(details(20)).toBe(18);
  expect(details(29)).toBe(27);
  expect(details(30)).toBe(27);
  expect(details(45)).toBe(37);
  for (let height = 20; height < 60; height++) expect(details(height + 1)).toBeGreaterThanOrEqual(details(height));
});
