import { describe, expect, test } from "bun:test";
import { UNCOMMITTED_HASH } from "../src/core/git/types";
import type { ProviderView } from "../src/core/provider-model";
import { getAvailableTabs, getDefaultDetailTab, getUncommittedProviderNotice } from "../src/tui/utils/tab-utils";
import { BUILT_IN_PROVIDERS, makeCommit } from "./test-helpers";

const commit = (hash: string) => makeCommit(hash, []);

describe("tab-utils", () => {
  test.each<[string, ProviderView, string]>([
    [UNCOMMITTED_HASH, "github-actions", "unstaged"],
    [UNCOMMITTED_HASH, "jenkins", "unstaged"],
    [UNCOMMITTED_HASH, "openshift", "unstaged"],
    [UNCOMMITTED_HASH, "snyk", "snyk"],
    ["a".repeat(40), "snyk", "snyk"],
    ["a".repeat(40), "git", "files"],
  ])("getDefaultDetailTab(%s, %s) → %s", (hash, view, expected) => {
    expect(getDefaultDetailTab(commit(hash), view, BUILT_IN_PROVIDERS)).toBe(expected);
  });

  test("getAvailableTabs handles git stashes, provider tabs, optional tabs, Snyk deps, and uncommitted", () => {
    const selected = commit("a".repeat(40));
    const input = {
      commit: selected,
      commitDetail: { ...selected, files: [{ path: "file.ts", status: "M" as const, additions: 1, deletions: 0 }] },
      uncommittedDetail: null,
      stashByParent: new Map([[selected.hash, [commit("b".repeat(40))]]]),
      providers: BUILT_IN_PROVIDERS,
    };
    const noPulls = (tab: string) => (tab === "github-pulls" ? null : undefined);
    expect(getAvailableTabs(input)).toEqual(["files", "stashes", "info"]);
    expect(getAvailableTabs({ ...input, activeProviderView: "git" })).toEqual(["files", "stashes", "info"]);
    expect(getAvailableTabs({ ...input, stashByParent: new Map(), activeProviderView: "git" })).toEqual([
      "files",
      "info",
    ]);
    for (const v of ["github-actions", "jenkins"] as const)
      expect(getAvailableTabs({ ...input, activeProviderView: v, tabLabel: noPulls })).toEqual([v, "info"]);
    expect(getAvailableTabs({ ...input, activeProviderView: "openshift" })).toEqual([
      "openshift",
      "openshift-events",
      "info",
    ]);

    const pullsOnlyOnSelected = (tab: string, sha: string) =>
      tab === "github-pulls" ? (sha === selected.hash ? "Pull requests" : null) : undefined;
    expect(getAvailableTabs({ ...input, activeProviderView: "github-actions", tabLabel: pullsOnlyOnSelected })).toEqual(
      ["github-actions", "github-pulls", "info"],
    );
    expect(
      getAvailableTabs({
        ...input,
        commit: commit("c".repeat(40)),
        activeProviderView: "github-actions",
        tabLabel: pullsOnlyOnSelected,
      }),
    ).toEqual(["github-actions", "info"]);

    for (const data of [
      null,
      {},
      { dependencyProjects: [] },
      ...["scanned", "skipped", "failed"].map(status => ({ dependencyProjects: [{ status }] })),
    ])
      expect(getAvailableTabs({ ...input, activeProviderView: "snyk", getCommitData: () => data })).toEqual([
        "snyk",
        "snyk-deps",
        "info",
      ]);
    expect(
      getAvailableTabs({ ...input, activeProviderView: "git", getCommitData: () => ({ dependencyProjects: [{}] }) }),
    ).toEqual(["files", "stashes", "info"]);

    const uncommitted = {
      ...input,
      commit: commit(UNCOMMITTED_HASH),
      uncommittedDetail: {
        staged: [],
        unstaged: [{ path: "package.json", status: "M" as const, additions: 1, deletions: 0 }],
        untracked: [],
      },
    };
    expect(
      getAvailableTabs({
        ...uncommitted,
        activeProviderView: "snyk",
        tabLabel: t => (t === "snyk-deps" ? null : undefined),
      }),
    ).toEqual(["snyk"]);
    expect(getAvailableTabs({ ...uncommitted, activeProviderView: "snyk", tabLabel: () => "Dependencies" })).toEqual([
      "snyk",
      "snyk-deps",
    ]);
    for (const v of ["github-actions", "jenkins", "openshift"] as const)
      expect(getAvailableTabs({ ...uncommitted, activeProviderView: v })).toEqual(["unstaged"]);
  });

  test("getUncommittedProviderNotice explains non-Snyk providers and hides on git/snyk", () => {
    expect(getUncommittedProviderNotice("snyk", BUILT_IN_PROVIDERS)).toBeNull();
    expect(getUncommittedProviderNotice("git", BUILT_IN_PROVIDERS)).toBeNull();
    expect(getUncommittedProviderNotice("github-actions", BUILT_IN_PROVIDERS)).toBe(
      "No GitHub data for uncommitted changes.",
    );
  });
});
