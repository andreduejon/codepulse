import { expect, test } from "bun:test";
import type { RefInfo } from "../../core/git/types";
import { INFO_OPEN, layoutBadges, rowBadges, STASHES_OPEN } from "./badge-layout";

const ref = (name: string, type: RefInfo["type"], isCurrent = false): RefInfo => ({ name, type, isCurrent });
const names = (badges: readonly { name: string }[]) => badges.map(badge => badge.name);

test("a row's badges: tags, branches, remotes, the stashes, then the provider's names; what a click on each opens", () => {
  const badges = rowBadges(
    [ref("origin/main", "remote"), ref("stash (2)", "stash"), ref("main", "branch", true), ref("v1.0", "tag")],
    [{ name: "PR #12", whole: true, open: { tab: "pulls", entry: "12" } }],
    true,
  );
  expect(names(badges)).toEqual(["v1.0", "main", "origin/main", "stash (2)", "PR #12"]);
  expect(badges.map(badge => badge.open)).toEqual([
    INFO_OPEN,
    INFO_OPEN,
    INFO_OPEN,
    STASHES_OPEN,
    { tab: "pulls", entry: "12" },
  ]);
  expect(badges[3]?.whole).toBe(true);
  expect(badges[4]?.provider).toBe(true);
});

test("the stashes' badge shows only in the Git view, where their tab is; the working tree's opens nothing", () => {
  expect(names(rowBadges([ref("main", "branch"), ref("stash (1)", "stash")], [], false))).toEqual(["main"]);
  expect(rowBadges([ref("Working tree", "uncommitted")], [], true)[0]?.open).toBeUndefined();
});

test("each group shows at most three; the rest go into its own +N", () => {
  const badges = rowBadges(
    [ref("a", "branch"), ref("b", "branch"), ref("c", "branch"), ref("d", "branch"), ref("stash (1)", "stash")],
    [1, 2, 3, 4, 5].map(n => ({ name: `ns-${n}` })),
    true,
  );
  const layout = layoutBadges(badges, 200);
  expect(names(layout.shown)).toEqual(["a", "b", "c", "stash (1)", "ns-1", "ns-2", "ns-3"]);
  expect(names(layout.hidden.ref)).toEqual(["d"]);
  expect(layout.hidden.stash).toEqual([]);
  expect(names(layout.hidden.provider)).toEqual(["ns-4", "ns-5"]);
});

test("a tight row cuts names first, then folds the least important: the stashes before other refs, the current branch last", () => {
  const badges = rowBadges(
    [ref("main", "branch", true), ref("origin/a-long-remote-branch-name", "remote"), ref("stash (2)", "stash")],
    [],
    true,
  );
  const roomy = layoutBadges(badges, 100);
  expect(names(roomy.shown)).toEqual(["main", "origin/a-long-remote-branch-name", "stash (2)"]);
  expect(roomy.maxLength).toBe(30);
  const cut = layoutBadges(badges, 40);
  expect(names(cut.shown)).toHaveLength(3);
  expect(cut.maxLength).toBeLessThan(30);
  const folded = layoutBadges(badges, 25);
  expect(names(folded.hidden.stash)).toEqual(["stash (2)"]);
  expect(names(folded.shown)).toContain("main");
  // Even with no room the most important stays, cut to 8 columns: a row never shows only `+N`s.
  const tight = layoutBadges(badges, 3);
  expect(names(tight.shown)).toEqual(["main"]);
  expect(tight.maxLength).toBe(8);
  expect(names(tight.hidden.ref)).toEqual(["origin/a-long-remote-branch-name"]);
});

test("a row with no checked-out branch keeps its first badge by rank: the provider's name, then a ref", () => {
  const withProvider = rowBadges(
    [ref("dev", "branch"), ref("origin/dev", "remote")],
    [{ name: "PR #12", whole: true }],
    true,
  );
  expect(names(layoutBadges(withProvider, 3).shown)).toEqual(["PR #12"]);
  const refsOnly = rowBadges([ref("dev", "branch"), ref("origin/dev", "remote")], [], true);
  expect(names(layoutBadges(refsOnly, 3).shown)).toEqual(["dev"]);
});
