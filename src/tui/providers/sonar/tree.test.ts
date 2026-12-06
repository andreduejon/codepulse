import { expect, test } from "bun:test";
import { type TreeNode, treeMarker, treeRows } from "./tree";

const tree: TreeNode<string>[] = [
  {
    key: "a",
    value: "shop · main",
    open: true,
    children: [
      {
        key: "a1",
        value: "Conditions",
        open: true,
        children: [
          { key: "a1x", value: "coverage" },
          { key: "a1y", value: "issues" },
        ],
      },
      { key: "a2", value: "Measures", children: [{ key: "a2x", value: "Security" }] },
    ],
  },
  { key: "b", value: "LOW" },
];

const drawn = (toggled: Set<string> = new Set()) =>
  treeRows(tree, toggled).map(row => `${row.prefix}${treeMarker(row)}${row.value}`);

test("a tree's rows: the top without a branch, each child with its own and the lines of the levels above", () => {
  expect(drawn()).toEqual([
    "▾ shop · main",
    "├─ ▾ Conditions",
    "│  ├─ coverage",
    "│  └─ issues",
    "└─ ▸ Measures",
    "· LOW",
  ]);
});

test("a node toggled against its default opens or closes, and what is under a closed one is left out", () => {
  expect(drawn(new Set(["a2", "a1"]))).toEqual([
    "▾ shop · main",
    "├─ ▸ Conditions",
    "└─ ▾ Measures",
    "   └─ Security",
    "· LOW",
  ]);
  expect(drawn(new Set(["a"]))).toEqual(["▸ shop · main", "· LOW"]);
});

test("with the top on branches too, as a CI tab's builds under its summary row, every level has its branch", () => {
  expect(
    treeRows(tree, new Set(), { branchedTop: true }).map(row => `${row.prefix}${treeMarker(row)}${row.value}`),
  ).toEqual([
    "├─ ▾ shop · main",
    "│  ├─ ▾ Conditions",
    "│  │  ├─ coverage",
    "│  │  └─ issues",
    "│  └─ ▸ Measures",
    "└─ LOW",
  ]);
});
