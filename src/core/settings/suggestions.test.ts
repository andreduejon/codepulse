import { describe, expect, test } from "bun:test";
import {
  appNameSuggestions,
  copySources,
  groupSuggestions,
  matchingSuggestions,
  OTHERS_GROUP,
  remoteRepoName,
  sharedValueSuggestions,
} from "./suggestions";

describe("groupSuggestions", () => {
  const known = [
    { path: "/code/shop-web", group: "shop" },
    { path: "/code/shop-api", group: "shop", appName: "Shop API" },
    { path: "/code/billing", group: "payments" },
    { path: "/code/notes" },
    { path: "/code/new", group: "mine" },
  ];

  test("lists the other repositories' groups, the fullest first, each noting its repositories", () => {
    expect(groupSuggestions(known, "/code/new")).toEqual([
      { value: "shop", note: "Shop API, shop-web" },
      { value: "payments", note: "billing" },
    ]);
  });

  test("a group many share is offered once, its note naming three and counting the rest", () => {
    const many = ["a", "b", "c", "d", "e"].map(name => ({ path: `/code/${name}`, group: "big" }));
    expect(groupSuggestions(many, "/code/x")).toEqual([{ value: "big", note: "a, b, c and 2 more" }]);
  });

  test("none when no other repository has a group", () => {
    expect(groupSuggestions([{ path: "/code/new", group: "mine" }], "/code/new")).toEqual([]);
  });
});

describe("sharedValueSuggestions", () => {
  const known = [
    { path: "/code/shop-web", group: "shop" },
    { path: "/code/shop-api", group: "shop" },
    { path: "/code/billing", group: "payments" },
    { path: "/code/new" },
  ];
  const jobs: Record<string, string[]> = {
    "/code/shop-web": ["https://ci/job/web", "https://ci/job/common"],
    "/code/shop-api": ["https://ci/job/api"],
    "/code/billing": ["https://ci/job/billing", "https://ci/job/common"],
  };

  test("a list's entries each, what this repository's group uses first under its name, then the others", () => {
    expect(sharedValueSuggestions(known, "/code/new", repo => jobs[repo.path], "shop")).toEqual([
      { value: "https://ci/job/common", note: "billing, shop-web", group: "shop" },
      { value: "https://ci/job/api", note: "shop-api", group: "shop" },
      { value: "https://ci/job/web", note: "shop-web", group: "shop" },
      { value: "https://ci/job/billing", note: "billing", group: OTHERS_GROUP },
    ]);
  });

  test("no headers without a group, when nothing comes from it, or when everything does", () => {
    const shopOnly = (repo: { path: string }) => (repo.path === "/code/billing" ? undefined : jobs[repo.path]);
    expect(sharedValueSuggestions(known, "/code/new", shopOnly, "shop").map(one => one.group)).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    for (const group of [undefined, "", "nobody"])
      expect(sharedValueSuggestions(known, "/code/new", repo => jobs[repo.path], group).map(one => one.group)).toEqual([
        undefined,
        undefined,
        undefined,
        undefined,
      ]);
  });
});

describe("copySources", () => {
  test("names each other repository as the project list does, sorted", () => {
    const known = [{ path: "/code/new" }, { path: "/code/web", appName: "Shop" }, { path: "/code/api" }];
    expect(copySources(known, "/code/new")).toEqual([
      { path: "/code/api", name: "api" },
      { path: "/code/web", name: "Shop" },
    ]);
  });

  test("a name two share gets as much of each folder as tells them apart, so each name is one repository", () => {
    const known = [
      { path: "/work/team-a/backend" },
      { path: "/work/team-b/backend" },
      { path: "/code/api", appName: "backend" },
    ];
    expect(copySources(known, "/code/new")).toEqual([
      { path: "/code/api", name: "backend (code/api)" },
      { path: "/work/team-a/backend", name: "backend (team-a/backend)" },
      { path: "/work/team-b/backend", name: "backend (team-b/backend)" },
    ]);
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
  const all = [{ value: "payments" }, { value: "shop" }, { value: "web-shop" }];

  test("all of them when nothing is typed", () => {
    expect(matchingSuggestions(all, "  ")).toEqual(all);
  });

  test("those holding what was typed, ignoring case, those starting with it first", () => {
    expect(matchingSuggestions(all, "SHO").map(suggestion => suggestion.value)).toEqual(["shop", "web-shop"]);
  });

  test("keeps each group together in its place as it narrows", () => {
    const grouped = [
      { value: "web-shop", group: "mine" },
      { value: "shop", group: OTHERS_GROUP },
      { value: "shopping", group: "mine" },
    ];
    expect(matchingSuggestions(grouped, "shop").map(suggestion => suggestion.value)).toEqual([
      "shopping",
      "web-shop",
      "shop",
    ]);
  });
});
