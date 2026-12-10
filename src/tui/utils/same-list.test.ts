import { expect, test } from "bun:test";
import { sameList } from "./same-list";

test("lists of the same items compare equal item by item, and a change in one item or the length doesn't", () => {
  const same = sameList<{ id: string; label: string }>((a, b) => a.id === b.id && a.label === b.label);
  const list = [
    { id: "files", label: "Files (6)" },
    { id: "info", label: "Info" },
  ];
  expect(
    same(
      list,
      list.map(tab => ({ ...tab })),
    ),
  ).toBe(true);
  expect(same(list, [{ id: "files", label: "Files (7)" }, list[1]])).toBe(false);
  expect(same(list, list.slice(0, 1))).toBe(false);
  expect(same([], [])).toBe(true);
});
