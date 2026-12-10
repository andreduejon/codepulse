import { describe, expect, test } from "bun:test";
import type { FileChange } from "../src/core/git/types";
import { buildFileTree, flattenFileTree } from "../src/tui/utils/file-tree";

const file = (path: string, status: FileChange["status"] = "M"): FileChange => ({
  path,
  additions: 1,
  deletions: 0,
  status,
});

describe("buildFileTree", () => {
  test("empty list, root file, and sorting of directories before files alphabetically", () => {
    expect(buildFileTree([])).toMatchObject({ name: "/", children: [] });
    const single = buildFileTree([file("README.md")]);
    expect(single.children).toHaveLength(1);
    expect(single.children[0]).toMatchObject({ name: "README.md", children: [], file: { path: "README.md" } });

    const sorted = buildFileTree([file("zebra.txt"), file("src/a.ts"), file("apple.txt")]);
    expect(sorted.children.map(c => [c.name, Boolean(c.file)])).toEqual([
      ["src", false],
      ["apple.txt", true],
      ["zebra.txt", true],
    ]);
    expect(buildFileTree([file("src/a.ts"), file("docs/b.md"), file("lib/c.ts")]).children.map(c => c.name)).toEqual([
      "docs",
      "lib",
      "src",
    ]);
    expect(
      buildFileTree([file("src/z.ts"), file("src/a.ts"), file("src/m.ts")]).children[0].children.map(c => c.name),
    ).toEqual(["a.ts", "m.ts", "z.ts"]);
  });

  test.each([
    ["single dir", ["src/index.ts"], "src", ["index.ts"]],
    ["nested single-child chain", ["src/components/dialogs/menu.tsx"], "src/components/dialogs", ["menu.tsx"]],
    ["deep chain", ["a/b/c/d/e/f.txt"], "a/b/c/d/e", ["f.txt"]],
    [
      "stops at multi-child dir",
      ["src/components/app.tsx", "src/components/graph.tsx"],
      "src/components",
      ["app.tsx", "graph.tsx"],
    ],
  ])("compaction (%s)", (_label, paths, dirName, children) => {
    const root = buildFileTree(paths.map(p => file(p)));
    expect(root.children).toHaveLength(1);
    expect(root.children[0].name).toBe(dirName);
    expect(root.children[0].file).toBeUndefined();
    expect(root.children[0].children.map(c => c.name)).toEqual(children);
  });

  test("mixed nesting depths and fullPath preservation", () => {
    const root = buildFileTree([
      file("README.md"),
      file("src/index.ts"),
      file("src/utils/date.ts"),
      file("src/utils/file-tree.ts"),
    ]);
    expect(root.children.map(c => c.name)).toEqual(["src", "README.md"]);
    const src = root.children[0];
    expect(src.children.map(c => c.name)).toEqual(["utils", "index.ts"]);
    expect(src.children[0].children.map(c => c.name)).toEqual(["date.ts", "file-tree.ts"]);

    const leaf = buildFileTree([file("src/utils/date.ts")]).children[0].children[0];
    expect(leaf.fullPath).toBe("src/utils/date.ts");
    expect(leaf.file?.path).toBe("src/utils/date.ts");
  });
});

describe("flattenFileTree", () => {
  const flat = (paths: string[], collapsed: string[] = []) =>
    flattenFileTree(buildFileTree(paths.map(p => file(p))), new Set(collapsed));

  test("empty, root files, nested dirs, sibling │ prefix, and multi-level depth", () => {
    expect(flat([])).toEqual([]);
    expect(flat(["README.md"]).map(r => [r.prefix, r.connector, r.name, r.isDir, r.depth])).toEqual([
      ["", "└─ ", "README.md", false, 0],
    ]);
    expect(flat(["a.txt", "b.txt", "c.txt"]).map(r => [r.prefix, r.connector, r.name])).toEqual([
      ["", "├─ ", "a.txt"],
      ["", "├─ ", "b.txt"],
      ["", "└─ ", "c.txt"],
    ]);
    expect(flat(["src/a.ts", "src/b.ts"]).map(r => [r.prefix, r.connector, r.name, r.isDir, r.depth])).toEqual([
      ["", "└─ ", "src/", true, 0],
      ["   ", "├─ ", "a.ts", false, 1],
      ["   ", "└─ ", "b.ts", false, 1],
    ]);
    expect(flat(["src/a.ts", "lib/b.ts"]).map(r => [r.prefix, r.connector, r.name])).toEqual([
      ["", "├─ ", "lib/"],
      ["│  ", "└─ ", "b.ts"],
      ["", "└─ ", "src/"],
      ["   ", "└─ ", "a.ts"],
    ]);
    expect(flat(["a/x.ts", "a/b/y.ts", "a/b/z.ts"]).map(r => [r.name, r.depth])).toEqual([
      ["a/", 0],
      ["b/", 1],
      ["y.ts", 2],
      ["z.ts", 2],
      ["x.ts", 1],
    ]);
  });

  test("collapsing directories, dirPath tracking, FileChange attachment, and larger trees", () => {
    const two = buildFileTree([file("src/a.ts"), file("src/b.ts")]);
    const srcPath = two.children[0].fullPath;
    expect(flattenFileTree(two, new Set([srcPath])).map(r => [r.name, r.isDir])).toEqual([["src/", true]]);
    const uncollapsed = flattenFileTree(two, new Set());
    expect(uncollapsed[0].dirPath).toBe(srcPath);
    expect(uncollapsed[0].file).toBeUndefined();
    expect(uncollapsed[1].dirPath).toBe(srcPath);

    const siblings = buildFileTree([file("src/a.ts"), file("lib/b.ts")]);
    expect(flattenFileTree(siblings, new Set([siblings.children[0].fullPath])).map(r => r.name)).toEqual([
      "lib/",
      "src/",
      "a.ts",
    ]);

    const added = flattenFileTree(buildFileTree([file("src/a.ts", "A")]), new Set()).find(r => !r.isDir);
    expect(added?.file).toMatchObject({ path: "src/a.ts", status: "A" });

    const many = flat(Array.from({ length: 10 }, (_, i) => `src/file${String(i).padStart(2, "0")}.ts`));
    expect(many).toHaveLength(11);
    expect(many[0].isDir).toBe(true);
    expect(many.filter(r => !r.isDir)).toHaveLength(10);
  });
});
