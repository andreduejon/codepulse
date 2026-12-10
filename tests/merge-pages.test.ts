import { describe, expect, test } from "bun:test";
import { mergeCommitPages } from "../src/core/git/merge-pages";
import { UNCOMMITTED_HASH } from "../src/core/git/types";
import { makeCommit } from "./test-helpers";

const makeUncommitted = () =>
  makeCommit(
    UNCOMMITTED_HASH,
    [],
    [{ name: "uncommitted", type: "uncommitted", isCurrent: false }],
    "Uncommitted changes",
  );

describe("mergeCommitPages", () => {
  test("appends pages, preserves single uncommitted node at index 0, and handles empty new page", () => {
    expect(
      mergeCommitPages(
        [makeCommit("aaa", []), makeCommit("bbb", ["aaa"])],
        [makeCommit("ccc", ["bbb"]), makeCommit("ddd", ["ccc"])],
        new Map(),
      ).map(c => c.hash),
    ).toEqual(["aaa", "bbb", "ccc", "ddd"]);
    expect(mergeCommitPages([makeCommit("aaa", [])], [], new Map()).map(c => c.hash)).toEqual(["aaa"]);
    expect(mergeCommitPages([makeCommit("aaa", [])], [makeCommit("bbb", ["aaa"])], new Map()).map(c => c.hash)).toEqual(
      ["aaa", "bbb"],
    );

    const withUncommitted = mergeCommitPages(
      [makeUncommitted(), makeCommit("aaa", [])],
      [makeCommit("bbb", ["aaa"])],
      new Map(),
    );
    expect(withUncommitted.map(c => c.hash)).toEqual([UNCOMMITTED_HASH, "aaa", "bbb"]);
    expect(withUncommitted.filter(c => c.hash === UNCOMMITTED_HASH)).toHaveLength(1);
  });

  test("injects stash count badges without duplicates, ignores absent parents, and handles full scenario", () => {
    const single = mergeCommitPages([makeCommit("aaa", [])], [], new Map([["aaa", [{ index: 0 }]]]));
    expect(single[0].refs.find(r => r.type === "stash")?.name).toBe("stash (1)");

    const multi = mergeCommitPages(
      [makeCommit("aaa", [])],
      [],
      new Map([["aaa", [{ index: 0 }, { index: 1 }, { index: 2 }]]]),
    );
    expect(multi[0].refs.find(r => r.type === "stash")?.name).toBe("stash (3)");

    const dedup = mergeCommitPages(
      [makeCommit("aaa", [], [{ name: "stash (1)", type: "stash", isCurrent: false }])],
      [],
      new Map([["aaa", [{ index: 0 }]]]),
    );
    expect(dedup[0].refs.filter(r => r.type === "stash")).toHaveLength(1);

    const onNew = mergeCommitPages(
      [makeCommit("aaa", [])],
      [makeCommit("bbb", ["aaa"])],
      new Map([["bbb", [{ index: 0 }]]]),
    );
    expect(onNew.find(c => c.hash === "bbb")?.refs.some(r => r.type === "stash")).toBe(true);

    const missing = mergeCommitPages([makeCommit("aaa", [])], [], new Map([["zzz", [{ index: 0 }]]]));
    expect(missing.some(c => c.refs.some(r => r.type === "stash"))).toBe(false);

    const full = mergeCommitPages(
      [makeUncommitted(), makeCommit("aaa", []), makeCommit("bbb", ["aaa"])],
      [makeCommit("ccc", ["bbb"]), makeCommit("ddd", ["ccc"])],
      new Map([
        ["bbb", [{ index: 0 }, { index: 1 }]],
        ["ddd", [{ index: 2 }]],
      ]),
    );
    expect(full.map(c => c.hash)).toEqual([UNCOMMITTED_HASH, "aaa", "bbb", "ccc", "ddd"]);
    expect(full.map(c => c.refs.find(r => r.type === "stash")?.name ?? null)).toEqual([
      null,
      null,
      "stash (2)",
      null,
      "stash (1)",
    ]);
  });
});
