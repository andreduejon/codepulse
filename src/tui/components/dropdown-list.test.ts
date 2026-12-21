import { describe, expect, test } from "bun:test";
import { chosenIndex, dropdownList, followTop, LIST_LIMIT, stepFrom } from "./dropdown-list";

const values = (...names: string[]) => names.map(value => ({ value }));
const shown = (lines: ReturnType<typeof dropdownList>["lines"]) =>
  lines.map(line => ("header" in line ? `# ${line.header}` : line.item.value));

describe("dropdownList", () => {
  test("its server's line first, each group's header before its first value, how many more after them", () => {
    const all = [
      { value: "a", group: "Built from shop" },
      { value: "b", group: "Other repositories" },
      ...Array.from({ length: LIST_LIMIT }, (_, at) => ({ value: `x${at}`, group: "Other repositories" })),
      { value: "hidden", typedOnly: true },
    ];
    const { items, lines } = dropdownList(all, "", "Loading from Jenkins…");
    expect(items).toHaveLength(LIST_LIMIT);
    expect(shown(lines).slice(0, 4)).toEqual([
      "# Loading from Jenkins…",
      "# Built from shop",
      "a",
      "# Other repositories",
    ]);
    expect(shown(lines).slice(-2)).toEqual(["# 100 of 102 · type to narrow", "# 1 more · type to find one"]);
    // Typing finds what was shown only to typing, and nothing is hidden then.
    expect(shown(dropdownList(all, "hid", null).lines)).toEqual(["hidden"]);
  });
});

describe("chosenIndex", () => {
  const items = [{ value: "a", added: true }, ...values("b", "c")];
  test("the chosen value wherever it is now, an added one never; none there, the first that can be while asked", () => {
    expect(chosenIndex(items, "c", false)).toBe(2);
    expect(chosenIndex([{ value: "new" }, ...items], "c", false)).toBe(3);
    expect(chosenIndex(items, "a", false)).toBe(-1);
    expect(chosenIndex(items, null, true)).toBe(1);
    expect(chosenIndex(items, "gone", false)).toBe(-1);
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

describe("followTop", () => {
  const { lines } = dropdownList(
    [
      { value: "listed", group: "Built from shop", added: true },
      ...Array.from({ length: 8 }, (_, at) => ({ value: `v${at}`, group: "Other repositories" })),
      ...Array.from({ length: LIST_LIMIT }, (_, at) => ({ value: `w${at}`, group: "Other repositories" })),
    ],
    "",
    null,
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
