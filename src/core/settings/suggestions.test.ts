import { describe, expect, test } from "bun:test";
import { appNameSuggestions, groupSuggestions, matchingSuggestions, remoteRepoName } from "./suggestions";

describe("groupSuggestions", () => {
  const known = [
    { path: "/code/shop-web", group: "shop" },
    { path: "/code/shop-api", group: "shop", appName: "Shop API" },
    { path: "/code/billing", group: "payments" },
    { path: "/code/notes" },
    { path: "/code/new", group: "mine" },
  ];

  test("lists the other repositories' groups, the fullest first, each naming its repositories", () => {
    expect(groupSuggestions(known, "/code/new")).toEqual([
      { value: "shop", note: "Shop API, shop-web" },
      { value: "payments", note: "billing" },
    ]);
  });

  test("counts the names past three", () => {
    const many = ["a", "b", "c", "d", "e"].map(name => ({ path: `/code/${name}`, group: "big" }));
    expect(groupSuggestions(many, "/code/x")).toEqual([{ value: "big", note: "a, b, c and 2 more" }]);
  });

  test("none when no other repository has a group", () => {
    expect(groupSuggestions([{ path: "/code/new", group: "mine" }], "/code/new")).toEqual([]);
  });
});

describe("appNameSuggestions", () => {
  test("the folder's name, then the remote's when it differs", () => {
    expect(appNameSuggestions("/code/shop", "git@github.com:acme/shop-web.git")).toEqual([
      { value: "shop", note: "folder name" },
      { value: "shop-web", note: "name on the remote" },
    ]);
  });

  test("the folder's name once when the remote has the same", () => {
    expect(appNameSuggestions("C:\\code\\shop", "https://github.com/acme/shop")).toEqual([
      { value: "shop", note: "folder name" },
    ]);
  });

  test("reads the remote's name from each form of address", () => {
    expect(remoteRepoName("git@github.com:acme/shop.git")).toBe("shop");
    expect(remoteRepoName("https://git.example.com/acme/shop.git/")).toBe("shop");
    expect(remoteRepoName("ssh://git@host:7999/acme/shop.git")).toBe("shop");
    expect(remoteRepoName("")).toBe("");
  });
});

describe("matchingSuggestions", () => {
  const all = [
    { value: "payments", note: "" },
    { value: "shop", note: "" },
    { value: "web-shop", note: "" },
  ];

  test("all of them when nothing is typed", () => {
    expect(matchingSuggestions(all, "  ")).toEqual(all);
  });

  test("those holding what was typed, ignoring case, those starting with it first", () => {
    expect(matchingSuggestions(all, "SHO").map(suggestion => suggestion.value)).toEqual(["shop", "web-shop"]);
  });
});
