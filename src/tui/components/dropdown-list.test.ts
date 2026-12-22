import { describe, expect, test } from "bun:test";
import {
  chosenIndex,
  dropdownList,
  followTop,
  LIST_LIMIT,
  listRows,
  stepFrom,
  typedAdded,
  visibleLines,
  wheelTo,
} from "./dropdown-list";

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
  test("the value typed whole is in the list, past the first 100 holding it too, and chosen", () => {
    const shop = "https://ci/job/shop";
    const all = [
      ...Array.from({ length: LIST_LIMIT }, (_, at) => ({ value: `${shop}-${at}`, group: "Built from shop" })),
      { value: shop, group: "Named after shop" },
    ];
    const { items, lines } = dropdownList(all, shop);
    expect(items).toHaveLength(LIST_LIMIT);
    expect(items[chosenIndex(items, null, shop)]?.value).toBe(shop);
    expect(shown(lines).slice(-3)).toEqual(["# Named after shop", shop, "# 100 of 101 · type to narrow"]);
  });
  test("the value held or chosen with ↑/↓ stays in the list and chosen when 100 others come before it", () => {
    // A saved Group past the 100th, or a job chosen before a server's 100 arrived above it.
    const held = "shared-job";
    const all = [...Array.from({ length: LIST_LIMIT }, (_, at) => ({ value: `server-${at}` })), { value: held }];
    const { items, lines } = dropdownList(all, "", held);
    expect(items).toHaveLength(LIST_LIMIT);
    expect(items[chosenIndex(items, held)]?.value).toBe(held);
    expect(shown(lines).slice(-2)).toEqual([held, "# 100 of 101 · type to narrow"]);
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
    // Its path typed whole too: Tab takes no other job holding it.
    expect(chosenIndex(jobs, null, "shop-api")).toBe(-1);
    expect(typedAdded(jobs, " shop-api")).toBe(true);
    expect(typedAdded(jobs, "shop")).toBe(false);
    expect(chosenIndex(jobs, null, "sho")).toBe(0);
  });
  test("a path two share, one added: the one that can be chosen", () => {
    const jobs = [
      { value: "https://a/job/shop", label: "shop", added: true },
      { value: "https://b/job/shop", label: "shop" },
    ];
    expect(chosenIndex(jobs, null, "shop")).toBe(1);
    expect(typedAdded(jobs, "shop")).toBe(false);
  });
  test("a whole address the list doesn't have, none: Enter and Tab keep it as typed", () => {
    const jobs = [{ value: "https://ci/job/demo/job/shop-nightly", label: "demo/shop-nightly" }];
    expect(chosenIndex(jobs, null, "https://ci/job/demo/job/shop")).toBe(-1);
    // A word still chooses the first holding it, and a choice made stays.
    expect(chosenIndex(jobs, null, "demo/shop")).toBe(0);
    expect(chosenIndex(jobs, jobs[0]?.value ?? null, "https://ci/job/demo/job/shop")).toBe(0);
  });
  test("none chosen (the wheel scrolled them away): none, whatever was typed", () => {
    expect(chosenIndex(values("shop"), false, "shop")).toBe(-1);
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
  const { lines } = dropdownList(
    [
      { value: "a", group: "A" },
      { value: "b", group: "B" },
      { value: "c", group: "B" },
    ],
    "",
  );
  test("a header ending what shows while more follow stays: without a gap, alone; with one, its first value in it", () => {
    expect(shown(visibleLines(lines, 0, 3).shown)).toEqual(["# A", "a", "# B"]);
    expect(shown(visibleLines(lines, 1, 3).shown)).toEqual(["a", "# B", "b"]);
    expect(shown(visibleLines(lines, 0, 3, 1).shown)).toEqual(["# A", "a", "# B", "b"]);
    expect(visibleLines(lines, 0, 3, 1).end).toBe(4);
  });
  test("each line the wheel moves shows as many lines, never two empty ones", () => {
    const { lines: long } = dropdownList(
      Array.from({ length: 12 }, (_, at) => ({ value: `v${at}`, group: `G${Math.floor(at / 2)}` })),
      "",
    );
    for (let top = 0; top + 4 <= long.length; top++) {
      const { shown: lines } = visibleLines(long, top, 4, 1);
      expect(lines).toHaveLength(5);
      expect(lines.filter(line => "header" in line && line.header === "").length).toBeLessThanOrEqual(1);
    }
    // At the end, the gap's empty line.
    expect(shown(visibleLines(long, long.length - 4, 4, 1).shown).at(-1)).toBe("# ");
  });
});

describe("wheelTo", () => {
  /** One job to choose, then twelve listed already. */
  const { lines } = dropdownList(
    [
      { value: "first", group: "Built from shop" },
      ...Array.from({ length: 12 }, (_, at) => ({ value: `z${at}`, group: "Built from shop", added: true })),
      { value: "last", group: "Built from shop" },
    ],
    "",
  );
  test("the chosen value scrolled away, the nearest shown is chosen, else none: Tab never takes one unseen", () => {
    expect(wheelTo(lines, 4, 0, 1, true)).toEqual({ top: 1 });
    expect(wheelTo(lines, 4, 1, 1, true)).toEqual({ top: 2, chosen: false });
    expect(wheelTo(lines, 4, 10, 1, true)).toEqual({ top: 11, chosen: "last" });
    // None chosen stays none.
    expect(wheelTo(lines, 4, 2, -1, false)).toEqual({ top: 1 });
  });
  test("the chosen value in the gap's line under its header shows: it stays chosen", () => {
    const { lines: grouped } = dropdownList(
      [
        { value: "a1", group: "A" },
        { value: "a2", group: "A" },
        { value: "b", group: "B" },
      ],
      "",
    );
    // From the line after `# A`: a1, a2, `# B`, and in the gap's line its `b`.
    expect(wheelTo(grouped, 3, 0, 4, true, 1)).toEqual({ top: 1 });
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
