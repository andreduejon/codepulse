import { describe, expect, test } from "bun:test";
import { chosenIndex, dropdownList, followTop, LIST_LIMIT, listRows, stepFrom, visibleLines } from "./dropdown-list";

const values = (...names: string[]) => names.map(value => ({ value }));
const shown = (lines: ReturnType<typeof dropdownList>["lines"]) =>
  lines.map(line => ("header" in line ? `# ${line.header}` : line.item.value));

describe("dropdownList", () => {
  test("each group's header before its first value, how many more after them", () => {
    const all = [
      { value: "a", group: "Built from shop" },
      { value: "b", group: "Used by other repositories" },
      ...Array.from({ length: LIST_LIMIT }, (_, at) => ({ value: `x${at}`, group: "Used by other repositories" })),
      { value: "hidden", typedOnly: true },
    ];
    const { items, lines } = dropdownList(all, "");
    expect(items).toHaveLength(LIST_LIMIT);
    expect(shown(lines).slice(0, 3)).toEqual(["# Built from shop", "a", "# Used by other repositories"]);
    expect(shown(lines).slice(-2)).toEqual(["# 100 of 102 · type to narrow", "# 1 more · type to find one"]);
    // Typing finds what was shown only to typing, and nothing is hidden then.
    expect(shown(dropdownList(all, "hid").lines)).toEqual(["hidden"]);
  });
});

describe("chosenIndex", () => {
  const added = { value: "added", added: true };
  const shared = { value: "shared" };
  const server = values("job-1", "job-2");
  test.each([
    ["nothing held: the first that can be", [added, shared], null, 1],
    ["nothing held, the server's values arriving above: the first of them", [...server, shared], null, 0],
    ["held, the server's values arriving above: still held", [...server, shared], "shared", 2],
    ["the field's value as it opened, listed once its server answers", [shared, ...server], "job-2", 2],
    ["held but not listed (typed away): the first", [shared, ...server], "gone", 0],
    ["an added one is never chosen", [added, shared], "added", 1],
    ["none can be", [added], null, -1],
  ] as const)("%s", (_, items, chosen, at) => {
    expect(chosenIndex(items, chosen)).toBe(at);
  });
  test("typed whole, the one it is, not the first holding it; one added already, none", () => {
    const jobs = [
      { value: "https://ci/job/shop-web", label: "shop-web" },
      { value: "https://ci/job/shop", label: "shop" },
      { value: "https://ci/job/shop-api", label: "shop-api", added: true },
    ];
    expect(chosenIndex(jobs, null, "https://ci/job/shop")).toBe(1);
    expect(chosenIndex(jobs, null, "shop ")).toBe(1);
    expect(chosenIndex(jobs, null, "https://ci/job/shop-api")).toBe(-1);
    expect(chosenIndex(jobs, null, "shop-api")).toBe(0);
    expect(chosenIndex(jobs, null, "sho")).toBe(0);
  });
});

describe("stepFrom", () => {
  test("skips what is added, round both ways; every one added, none", () => {
    const items = [...values("a"), { value: "b", added: true }, ...values("c")];
    expect(stepFrom(items, 0, 1)).toBe(2);
    expect(stepFrom(items, 2, 1)).toBe(0);
    expect(stepFrom(items, 0, -1)).toBe(2);
    expect(stepFrom(items, -1, 1)).toBe(0);
    expect(stepFrom([{ value: "a", added: true }], 0, 1)).toBe(-1);
  });
});

describe("listRows", () => {
  test.each([
    ["short: all of it", 4, 3, 20, { rows: 4, gap: 0, scrolls: false }],
    ["long: seven values and their headers, an empty line and ↓ more", 30, 25, 20, { rows: 12, gap: 1, scrolls: true }],
    ["little room: what fits, an empty line and ↓ more", 30, 25, 6, { rows: 4, gap: 1, scrolls: true }],
    ["four lines: a header, two values and ↓ more, no empty line", 30, 25, 4, { rows: 3, gap: 0, scrolls: true }],
    ["no room: three lines at least, ↓ more without its empty line", 30, 25, 1, { rows: 2, gap: 0, scrolls: true }],
  ] as const)("%s", (_, lines, items, room, layout) => {
    expect(listRows(lines, items, room)).toEqual(layout);
  });
});

describe("visibleLines", () => {
  test("a header ending what shows while more follow is an empty line; at the end it stays", () => {
    const { lines } = dropdownList([{ value: "a", group: "A" }, { value: "b", group: "B" }, ...values()], "");
    expect(shown(visibleLines(lines, 0, 3))).toEqual(["# A", "a", "# "]);
    expect(shown(visibleLines(lines, 1, 3))).toEqual(["a", "# B", "b"]);
  });
});

describe("followTop", () => {
  const { lines } = dropdownList(
    [
      { value: "listed", group: "Built from shop", added: true },
      ...Array.from({ length: 8 }, (_, at) => ({ value: `v${at}`, group: "Used by other repositories" })),
      ...Array.from({ length: LIST_LIMIT }, (_, at) => ({ value: `w${at}`, group: "Used by other repositories" })),
    ],
    "",
  );
  const lineOf = (value: string) => lines.findIndex(line => "item" in line && line.item.value === value);
  test("the first that can be chosen brings back what can't be above it: its header, one added", () => {
    expect(followTop(lines, lineOf("v0"), 5, 4)).toBe(0);
  });
  test("the last brings what ends the list into view", () => {
    const last = lines.findLastIndex(line => "item" in line);
    expect(lines.length - 1).toBeGreaterThan(last);
    const top = followTop(lines, last, 0, 4);
    expect(top + 4).toBe(lines.length);
  });
  test("one in view moves nothing", () => {
    expect(followTop(lines, lineOf("v2"), 2, 4)).toBe(2);
  });
});
