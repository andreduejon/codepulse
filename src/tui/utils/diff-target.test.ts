import { expect, test } from "bun:test";
import type { FileChange } from "../../core/git/types";
import { buildDiffTarget } from "./diff-target";

const file = (path: string, status: FileChange["status"]): FileChange => ({ path, status, additions: 1, deletions: 0 });

test("the diff goes through the files in the list's order, folders first, each with its status", () => {
  // Git's order: by path. The list: a tree, folders before files.
  const files = [file("README.md", "M"), file("src/cart.ts", "A"), file("src/z/deep.ts", "D")];
  const target = buildDiffTarget("abc", "README.md", "commit", files);
  expect(target.fileList).toEqual(["src/z/deep.ts", "src/cart.ts", "README.md"]);
  expect(target.fileIndex).toBe(2);
  expect(target.status).toBe("M");
  expect(target.statuses).toEqual(["D", "A", "M"]);
});
