import { expect, test } from "bun:test";
import { buildFileTree, flattenFileTree } from "./file-tree";

test("a file or folder name with a line break shows on one line, the break as its picture", () => {
  const file = (path: string) => ({ path, status: "A" as const, additions: 1, deletions: 0 });
  const rows = flattenFileTree(buildFileTree([file("two\nlines/a\r\nb.txt")]), new Set());
  expect(rows.map(row => row.name)).toEqual(["two␊lines/", "a␍␊b.txt"]);
  expect(rows[1]?.file?.path).toBe("two\nlines/a\r\nb.txt");
});
