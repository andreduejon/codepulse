import { describe, expect, test } from "bun:test";
import {
  buildStashByParent,
  computeSilentMaxCount,
  computeTargetIndex,
  findCurrentHeadHash,
  injectUncommittedNode,
  isStaleResult,
} from "../src/core/git/loading";
import { UNCOMMITTED_HASH } from "../src/core/git/types";
import { br, makeCommit, makeRow } from "./test-helpers";

const many = (n: number) => Array.from({ length: n }, (_, i) => makeCommit(`h${i}`, []));

describe("computeSilentMaxCount", () => {
  test.each([
    ["normal load", [makeCommit("a", []), makeCommit("b", [])], false, false, 200],
    ["silent below pageSize", [makeCommit("a", []), makeCommit("b", [])], true, false, 200],
    ["silent above pageSize", many(300), true, false, 300],
    ["preserveLoaded above pageSize", many(250), false, true, 250],
    ["excludes synthetic uncommitted node", [makeCommit(UNCOMMITTED_HASH, []), ...many(250)], true, false, 250],
    ["both silent and preserveLoaded", many(350), true, true, 350],
  ])("%s", (_l, commits, silent, preserve, expected) => {
    expect(computeSilentMaxCount(200, commits, silent, preserve)).toBe(expected);
  });
});

describe("isStaleResult", () => {
  test.each([
    ["identical lists", [makeCommit("abc", [], [br("main", true)])], [makeCommit("abc", [], [br("main", true)])], true],
    ["empty lists", [], [], true],
    ["length differs", [makeCommit("a", [])], [makeCommit("a", []), makeCommit("b", [])], false],
    ["hash changed", [makeCommit("a", []), makeCommit("b", [])], [makeCommit("a", []), makeCommit("c", [])], false],
    ["ref changed", [makeCommit("a", [], [br("main", true)])], [makeCommit("a", [], [br("main")])], false],
    ["ref added", [makeCommit("a", [])], [makeCommit("a", [], [br("main")])], false],
  ])("%s → %s", (_l, a, b, expected) => expect(isStaleResult(a, b)).toBe(expected));
});

describe("findCurrentHeadHash", () => {
  test.each([
    [
      "current ref after other branch",
      [makeCommit("other", [], [br("other")]), makeCommit("head", [], [br("main", true)])],
      "head",
    ],
    ["detached HEAD", [makeCommit("det", [], [{ name: "HEAD", type: "head", isCurrent: true }])], "det"],
    ["no HEAD loaded", [makeCommit("other", [])], undefined],
  ])("%s", (_l, commits, expected) => expect(findCurrentHeadHash(commits)).toBe(expected));
});

test("injectUncommittedNode prepends synthetic node pointing at HEAD without altering existing commits", () => {
  const original = makeCommit("head", [], [br("main", true)]);
  const commits = [original];
  injectUncommittedNode(commits, "head");
  expect(commits).toHaveLength(2);
  expect(commits[0]).toMatchObject({
    hash: UNCOMMITTED_HASH,
    parents: ["head"],
    subject: "Uncommitted changes",
    refs: [{ type: "uncommitted", name: "uncommitted" }],
  });
  expect(commits[1]).toBe(original);
});

describe("buildStashByParent", () => {
  test("groups stashes by loaded parent, ignores orphan/unloaded stashes, and injects count badges", () => {
    expect(buildStashByParent([], [makeCommit("a", [])]).size).toBe(0);
    expect(
      buildStashByParent([makeCommit("s1", ["not-loaded"]), makeCommit("s2", [])], [makeCommit("present", [])]).size,
    ).toBe(0);

    const p1 = makeCommit("parent1", []);
    const p2 = makeCommit("parent2", []);
    const map = buildStashByParent(
      [makeCommit("s1", ["parent1"]), makeCommit("s2", ["parent1"]), makeCommit("s3", ["parent2"])],
      [p1, p2],
    );
    expect(map.size).toBe(2);
    expect(map.get("parent1")).toHaveLength(2);
    expect(map.get("parent2")).toHaveLength(1);
    expect(p1.refs.find(r => r.type === "stash")?.name).toBe("stash (2)");

    const p3 = makeCommit("p3", []);
    buildStashByParent([makeCommit("s1", ["p3"]), makeCommit("s2", ["p3"]), makeCommit("s3", ["p3"])], [p3]);
    expect(p3.refs.find(r => r.type === "stash")?.name).toBe("stash (3)");
  });
});

describe("computeTargetIndex", () => {
  test.each([
    ["fallback 0", [makeRow("a"), makeRow("b"), makeRow("c")], undefined, 0],
    ["current-branch row", [makeRow("a"), makeRow("b", true), makeRow("c")], undefined, 1],
    ["stickyHash found", [makeRow("a"), makeRow("b"), makeRow("c", true)], "b", 1],
    ["stickyHash beats current branch", [makeRow("a"), makeRow("b", true), makeRow("c")], "c", 2],
    ["missing stickyHash falls back to current branch", [makeRow("a"), makeRow("b", true), makeRow("c")], "gone", 1],
    ["missing stickyHash without current branch → 0", [makeRow("a"), makeRow("b"), makeRow("c")], "gone", 0],
    ["empty rows", [], undefined, 0],
    ["empty rows with stickyHash", [], "abc", 0],
  ])("%s", (_l, rows, stickyHash, expected) => expect(computeTargetIndex(rows, stickyHash)).toBe(expected));
});
