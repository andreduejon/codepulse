import { expect, test } from "bun:test";
import type { Branch } from "../../core/git/types";
import { type BranchTabInput, branchItems, branchTrackWidths } from "./menu-branch-items";
import type { SettingItem } from "./menu-items-types";

const branch = (name: string, extra: Partial<Branch> = {}): Branch => ({
  name,
  isCurrent: false,
  isRemote: false,
  lastCommitHash: "a".repeat(40),
  ...extra,
});
const describe = (items: readonly SettingItem[]) =>
  items.map(item =>
    item.kind === "badge" || item.kind === "branch"
      ? `${item.kind}:${item.name}`
      : `${item.kind}:${"label" in item ? item.label : ""}`,
  );

const input = (extra: Partial<BranchTabInput> = {}): BranchTabInput => ({
  branches: [
    branch("feature"),
    branch("main", { isCurrent: true, upstream: "origin/main", ahead: 12, behind: 3 }),
    branch("origin/main", { isRemote: true }),
  ],
  currentBranch: "main",
  shown: null,
  viewing: false,
  colorIndex: () => 0,
  collapsed: { local: () => false, remote: () => false },
  toggle: { local: () => {}, remote: () => {} },
  view: () => {},
  ...extra,
});

test("checked out, showing, Clear filter, then local (the current first) and remote branches", () => {
  expect(describe(branchItems(input()))).toEqual([
    "header:Checked out",
    "badge:main",
    "header:Showing",
    "badge:(all branches)",
    "header:Actions",
    "action:Clear filter",
    "section:Local",
    "branch:main",
    "branch:feature",
    "section:Remote",
    "branch:origin/main",
  ]);
});

test("a folded section hides its branches; no remote ones, no Remote; no local ones, a line saying so", () => {
  const folded = branchItems(input({ collapsed: { local: () => true, remote: () => true } }));
  expect(describe(folded).slice(-2)).toEqual(["section:Local", "section:Remote"]);
  const localOnly = branchItems(input({ branches: [] }));
  expect(describe(localOnly).slice(-2)).toEqual(["section:Local", "info:"]);
});

test("a branch row views it; Clear filter only while one is viewed; the ahead and behind columns line up", () => {
  const viewed: (string | null)[] = [];
  const items = branchItems(input({ viewing: true, shown: "feature", view: branch => viewed.push(branch) }));
  const clear = items.find(item => item.kind === "action");
  expect(clear?.kind === "action" && clear.disabled?.()).toBe(false);
  if (clear?.kind === "action") clear.run();
  const feature = items.find(item => item.kind === "branch" && item.name === "feature");
  if (feature?.kind === "branch") feature.run();
  // By its full ref: a tag named "feature" would come first under its short name.
  expect(viewed).toEqual([null, "refs/heads/feature"]);
  expect(describe(items)[3]).toBe("badge:feature");
  expect(branchTrackWidths(items)).toEqual({ addColWidth: 3, delColWidth: 2 });
});

test("a detached HEAD is the badge's HEAD, not a local branch to show", () => {
  const items = branchItems(
    input({
      branches: [branch("(HEAD detached at 1a2b3c4)", { isCurrent: true }), branch("main")],
      currentBranch: "HEAD",
    }),
  );
  expect(describe(items).filter(item => item.startsWith("branch:"))).toEqual(["branch:main"]);
  expect(describe(items)).toContain("badge:HEAD");
});
