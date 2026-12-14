import { expect, test } from "bun:test";
import { createRoot } from "solid-js";
import { buildGraph } from "../src/core/git/graph";
import { createAppState } from "../src/tui/context/state";
import { useAncestry } from "../src/tui/hooks/use-ancestry";

function rowsOf(list: Array<{ hash: string; parents: string[] }>) {
  return buildGraph(
    list.map(commit => ({
      ...commit,
      shortHash: commit.hash,
      subject: commit.hash,
      body: "",
      author: "Author",
      authorEmail: "author@example.com",
      authorDate: "2026-01-01T00:00:00Z",
      committer: "Author",
      committerEmail: "author@example.com",
      commitDate: "2026-01-01T00:00:00Z",
      refs: [],
    })),
  );
}

test("ancestry ends when its commit is no longer in the rows (another branch viewed), and stays when it still is", () => {
  const { state, actions, ancestry, dispose } = createRoot(dispose => {
    const { state, actions } = createAppState(100, 0, 0);
    actions.setGraphRows(
      rowsOf([
        { hash: "main", parents: ["base"] },
        { hash: "side", parents: ["base"] },
        { hash: "base", parents: [] },
      ]),
    );
    return { state, actions, ancestry: useAncestry(state, actions), dispose };
  });
  try {
    ancestry.setAnchor("main");
    // A refresh that keeps the commit keeps its chain.
    actions.setGraphRows(
      rowsOf([
        { hash: "new", parents: ["main"] },
        { hash: "main", parents: ["base"] },
        { hash: "base", parents: [] },
      ]),
    );
    expect(state.ancestrySet()).toEqual(new Set(["new", "main", "base"]));
    // Only the other branch: the commit is gone, so nothing is dimmed and j/k move again.
    actions.setGraphRows(
      rowsOf([
        { hash: "side", parents: ["base"] },
        { hash: "base", parents: [] },
      ]),
    );
    expect(state.ancestrySet()).toBeNull();
    expect(state.ancestryAnchor()).toBeNull();
  } finally {
    dispose();
  }
});

test("mouse selection reanchors only outside active chain; cursor moves preserve anchor", () => {
  createRoot(dispose => {
    try {
      const { state, actions } = createAppState(100, 0, 0);
      const commits = [
        { hash: "main", parents: ["base"] },
        { hash: "side", parents: ["base"] },
        { hash: "base", parents: [] },
      ].map(commit => ({
        ...commit,
        shortHash: commit.hash,
        subject: commit.hash,
        body: "",
        author: "Author",
        authorEmail: "author@example.com",
        authorDate: "2026-01-01T00:00:00Z",
        committer: "Author",
        committerEmail: "author@example.com",
        commitDate: "2026-01-01T00:00:00Z",
        refs: [],
      }));
      actions.setGraphRows(buildGraph(commits));
      const ancestry = useAncestry(state, actions);
      ancestry.reanchorIfOutsideChain("side");
      expect(state.ancestrySet()).toBeNull();
      ancestry.setAnchor("main");
      const mainChain = state.ancestrySet();
      expect(mainChain).toEqual(new Set(["main", "base"]));
      ancestry.reanchorIfOutsideChain("base");
      expect(state.ancestrySet()).toBe(mainChain);
      actions.moveCursor(1);
      expect(state.ancestrySet()).toBe(mainChain);
      ancestry.reanchorIfOutsideChain("side");
      expect(state.ancestrySet()).toEqual(new Set(["side", "base"]));
      const sideChain = state.ancestrySet();
      actions.moveCursor(1);
      expect(state.ancestrySet()).toBe(sideChain);
    } finally {
      dispose();
    }
  });
});
