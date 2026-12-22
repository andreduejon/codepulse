import { describe, expect, test } from "bun:test";
import { samePath } from "../paths";
import {
  appNameSuggestions,
  copySources,
  groupSuggestions,
  matchingSuggestions,
  namesInWords,
  OTHERS_GROUP,
  ownGroupHeader,
  remoteRepoName,
  sharedValueSuggestions,
  withLooked,
} from "./suggestions";

describe("groupSuggestions", () => {
  const known = [
    { path: "/code/shop-web", group: "shop" },
    { path: "/code/shop-api", group: "shop", appName: "Shop API" },
    { path: "/code/billing", group: "payments" },
    { path: "/code/notes" },
    { path: "/code/new", group: "mine" },
  ];

  test("lists the other repositories' groups, the fullest first, each saying its repositories", () => {
    expect(groupSuggestions(known, "/code/new")).toEqual([
      { value: "shop", about: "Used by Shop API and shop-web." },
      { value: "payments", about: "Used by billing." },
    ]);
  });

  test("a group many share is offered once, naming five of them and counting the rest", () => {
    const many = ["a", "b", "c", "d", "e", "f", "g"].map(name => ({ path: `/code/${name}`, group: "big" }));
    expect(groupSuggestions(many, "/code/x")).toEqual([{ value: "big", about: "Used by a, b, c, d, e and 2 more." }]);
  });

  test("names read as a sentence says them", () => {
    expect(namesInWords([])).toBe("");
    expect(namesInWords(["shop"])).toBe("shop");
    expect(namesInWords(["shop", "web"])).toBe("shop and web");
    expect(namesInWords(["a", "b", "c"])).toBe("a, b and c");
    expect(namesInWords(["a", "b", "c"], 1)).toBe("a and 2 more");
  });

  test("none when no other repository has a group", () => {
    expect(groupSuggestions([{ path: "/code/new", group: "mine" }], "/code/new")).toEqual([]);
  });

  test("on Windows the open repository, named by Git as C:/…, isn't another one", () => {
    const windows = (a: string, b: string) => samePath(a, b, true);
    const known = [
      { path: "C:\\code\\Shop", group: "mine" },
      { path: "C:\\code\\web", group: "web" },
    ];
    expect(groupSuggestions(known, "c:/code/shop", windows).map(one => one.value)).toEqual(["web"]);
    expect(copySources(known, "c:/code/shop", windows).map(one => one.name)).toEqual(["web"]);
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

  test("a list's entries each, what this repository's group uses first under its header, then the others", () => {
    expect(sharedValueSuggestions(known, "/code/new", repo => jobs[repo.path], "shop")).toEqual([
      { value: "https://ci/job/common", about: "Used by billing and shop-web.", group: ownGroupHeader("shop") },
      { value: "https://ci/job/api", about: "Used by shop-api.", group: ownGroupHeader("shop") },
      { value: "https://ci/job/web", about: "Used by shop-web.", group: ownGroupHeader("shop") },
      { value: "https://ci/job/billing", about: "Used by billing.", group: OTHERS_GROUP },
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
  test("the remote's name when it differs from the folder's", () => {
    expect(appNameSuggestions("/code/shop", "git@github.com:acme/shop-web.git")).toEqual([
      { value: "shop-web", about: "The name in the remote's address." },
    ]);
  });

  test("nothing when the remote has the folder's name: that shows without an app name", () => {
    expect(appNameSuggestions("C:\\code\\shop", "https://github.com/acme/shop")).toEqual([]);
    expect(appNameSuggestions("/code/shop", "")).toEqual([]);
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

  test("one shown only to typing waits for what it holds to be typed", () => {
    const other = { value: "billing", typedOnly: true };
    expect(matchingSuggestions([...all, other], "")).toEqual(all);
    expect(matchingSuggestions([...all, other], "bill")).toEqual([other]);
    // Nothing to choose but it: the one match is listed already.
    const listed = { value: "shop", added: true };
    expect(matchingSuggestions([listed, other], "")).toEqual([listed, other]);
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

describe("withLooked", () => {
  test("the server's first, then what other repositories use that it didn't name, under a header of their own", () => {
    const looked = [{ value: "a", group: "On the server" }];
    expect(withLooked(looked, [{ value: "a" }, { value: "b", about: "Used by shop." }])).toEqual([
      { value: "a", group: "On the server" },
      { value: "b", group: OTHERS_GROUP, about: "Used by shop." },
    ]);
  });
  test("nothing from the server: the others' as they were, without a header", () => {
    expect(withLooked([], [{ value: "b" }])).toEqual([{ value: "b" }]);
  });
});

test("typing matches what a value shows (a job's path) as well as the value", () => {
  const job = { value: "https://ci/job/e-ant/job/backend", label: "e-ant/backend" };
  expect(matchingSuggestions([job, { value: "https://ci/job/arcos" }], "e-ant/back")).toEqual([job]);
});
