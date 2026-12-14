import { expect, test } from "bun:test";
import type { HighlightMode } from "./app-state";
import type { Commit } from "./git/types";
import { clickNodeAncestry, toggleAncestry } from "./highlights";

function harness(ancestry: Set<string> | null, mode: HighlightMode = ancestry ? "ancestry" : null) {
  const app = { search: "fix", path: "src" as string | null, anchor: null as string | null, cleared: false };
  const ports = {
    state: {
      ancestrySet: () => ancestry,
      highlightMode: () => mode,
      selectedCommit: () => ({ hash: "abc" }) as Commit,
    },
    actions: {
      setSearchQuery: (query: string) => {
        app.search = query;
      },
      setPathFilter: (path: string | null) => {
        app.path = path;
      },
      setPathMatchSet: () => {},
    },
    setAnchor: (hash: string) => {
      app.anchor = hash;
    },
    clearAnchor: () => {
      app.cleared = true;
    },
  };
  return { app, ports };
}

test("ancestry turns on at the selected commit and ends search and path mode", () => {
  const h = harness(null);
  toggleAncestry(h.ports);
  expect(h.app).toEqual({ search: "", path: null, anchor: "abc", cleared: false });
});

test("ancestry that is on turns off and leaves the other modes alone", () => {
  const h = harness(new Set(["abc"]));
  toggleAncestry(h.ports);
  expect(h.app).toEqual({ search: "fix", path: "src", anchor: null, cleared: true });
});

test("a click on a node turns ancestry on through its commit", () => {
  const h = harness(null);
  clickNodeAncestry(h.ports, "def", null);
  expect(h.app).toEqual({ search: "fix", path: "src", anchor: "def", cleared: false });
});

test("in search or path mode a click on a node only selects its row: the mode stays", () => {
  for (const mode of ["search", "path"] as const) {
    const h = harness(null, mode);
    clickNodeAncestry(h.ports, "def", null);
    expect(h.app).toEqual({ search: "fix", path: "src", anchor: null, cleared: false });
  }
});

test("a click on the node ancestry runs through turns it off", () => {
  const h = harness(new Set(["abc", "def"]));
  clickNodeAncestry(h.ports, "def", "def");
  expect(h.app).toEqual({ search: "fix", path: "src", anchor: null, cleared: true });
});

test("a click on another commit's node moves ancestry there, also inside the chain", () => {
  const h = harness(new Set(["abc", "def"]));
  clickNodeAncestry(h.ports, "abc", "def");
  expect(h.app.anchor).toBe("abc");
  expect(h.app.cleared).toBe(false);
});
