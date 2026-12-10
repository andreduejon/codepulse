import { describe, expect, test } from "bun:test";
import { matchCommit, parseSearchQuery } from "../src/core/search";
import { makeCommit, rem } from "./test-helpers";

describe("parseSearchQuery", () => {
  test.each([
    ["", ""],
    ["   ", ""],
    ["Fix Bug", "fix bug"],
    ["/[invalid(/", "/[invalid(/"],
    ["/", "/"],
    ["//", "//"],
    ["/partial", "/partial"],
    ["partial/", "partial/"],
  ])("substring mode for %j → %j", (query, substring) => {
    expect(parseSearchQuery(query)).toMatchObject({ mode: "substring", substring, regex: null });
  });

  test("regex mode trims slashes, preserves raw, and compiles case-insensitively", () => {
    const q = parseSearchQuery("/fix.*bug/");
    expect(q).toMatchObject({ mode: "regex", raw: "/fix.*bug/" });
    expect(q.regex?.source).toBe("fix.*bug");
    expect(q.regex?.flags).toContain("i");
    expect(["fix", "FIX", "Fix"].every(s => parseSearchQuery("/FIX/").regex?.test(s))).toBe(true);
    expect(parseSearchQuery("  /fix/  ")).toMatchObject({
      mode: "regex",
      regex: expect.objectContaining({ source: "fix" }),
    });
    const special = parseSearchQuery("/^feat\\(.*\\):/");
    expect([special.regex?.test("feat(core): add search"), special.regex?.test("fix: something")]).toEqual([
      true,
      false,
    ]);
    const alt = parseSearchQuery("/fix|feat|refactor/");
    expect(["fix: bug", "feat: new", "refactor: cleanup", "docs: update"].map(s => alt.regex?.test(s))).toEqual([
      true,
      true,
      true,
      false,
    ]);
  });
});

describe("matchCommit", () => {
  const commit = Object.assign(
    makeCommit(
      "abc1234567890",
      ["def456"],
      [{ name: "main", type: "head", isCurrent: true }, rem("origin/main")],
      "feat: add search functionality",
    ),
    { author: "Jane Doe" },
  );

  test.each([
    ["", true],
    ["SEARCH", true],
    ["jane", true],
    ["abc1234", true],
    ["origin/main", true],
    ["567890", false],
    ["/^feat:/", true],
    ["/^fix:/", false],
    ["/jane.*doe/", true],
    ["/origin\\/main/", true],
    ["/[invalid(/", false],
    ["/(feat|fix):/", true],
  ])("query %j → %s", (query, expected) => expect(matchCommit(commit, parseSearchQuery(query))).toBe(expected));

  test("matches commit with no refs via subject", () => {
    const noRefs = Object.assign(makeCommit("bbb0000000000", [], [], "chore: update deps"), { author: "Bob" });
    expect(matchCommit(noRefs, parseSearchQuery("update deps"))).toBe(true);
  });
});
