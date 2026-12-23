import { expect, spyOn, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as cacheManagement from "./adapters/cache/cache-management";
import { providerCacheStore } from "./adapters/cache/cache-store";
import { gitCli } from "./adapters/git/git-cli";
import * as config from "./adapters/settings/config";
import { fileSettings } from "./adapters/settings/settings-file";
import * as themeFile from "./adapters/settings/theme-file";
import * as errorLog from "./adapters/system/error-log";
import { getDebugEvents } from "./core/debug-events";
import type { GitPort } from "./core/git/port";
import type { SettingsPort } from "./core/settings/port";
import { readingEarly, recordUnexpectedError, startupProps } from "./main";
import { makeCommit } from "./testing/fixtures";
import { removeFolder } from "./testing/remove-folder";
import { settle } from "./testing/wait";

test("`codepulse xyz` without a folder xyz opens the project selector saying so, instead of a fatal error", async () => {
  const missing = join(import.meta.dir, "no-such-folder-for-codepulse");
  const spies = [
    spyOn(cacheManagement, "cleanupInactiveProviderCaches").mockReturnValue(0),
    spyOn(config, "loadConfig").mockReturnValue({ config: {}, warnings: [] }),
    spyOn(config, "getKnownRepoInfos").mockReturnValue([]),
    spyOn(themeFile, "readCustomThemesFile").mockReturnValue(null),
  ];
  try {
    const props = await startupProps(["bun", "codepulse", missing]);
    expect(props.startupMode).toEqual({
      kind: "selector",
      message: "Hmm, that directory doesn't exist",
      messagePath: missing,
      knownRepos: [],
    });
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
});

test("startup hands the app the cleanup of the cache of the ports it is given, not the process's default cache", async () => {
  const missing = join(import.meta.dir, "no-such-folder-for-codepulse");
  const own = providerCacheStore(join(import.meta.dir, "no-such-cache-for-codepulse"));
  const cleaned = spyOn(own, "cleanupInactive").mockReturnValue(0);
  const order: string[] = [];
  cleaned.mockImplementation(() => {
    order.push("cleanup");
    return 0;
  });
  const tidied = spyOn(own, "tidy").mockImplementation(async () => {
    order.push("tidy");
    return 0;
  });
  const spies = [
    spyOn(cacheManagement, "cleanupInactiveProviderCaches").mockReturnValue(0),
    spyOn(config, "loadConfig").mockReturnValue({ config: {}, warnings: [] }),
    spyOn(config, "getKnownRepoInfos").mockReturnValue([]),
    spyOn(themeFile, "readCustomThemesFile").mockReturnValue(null),
  ];
  try {
    const props = await startupProps(["bun", "codepulse", missing], { cacheStore: own });
    // Not before the first frame: the app runs it once it is drawn.
    expect(cleaned).not.toHaveBeenCalled();
    expect(tidied).not.toHaveBeenCalled();
    props.cleanupCache?.();
    expect(cleaned).toHaveBeenCalledTimes(1);
    // Then what an older codepulse stored moves over.
    expect(order).toEqual(["cleanup", "tidy"]);
    expect(spies[0]).not.toHaveBeenCalled();
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
});

test("with a Git older than 2.17, or none, codepulse doesn't start: the error screen says which Git it needs", async () => {
  const spies = [
    spyOn(cacheManagement, "cleanupInactiveProviderCaches").mockReturnValue(0),
    spyOn(config, "loadConfig").mockReturnValue({ config: {}, warnings: [] }),
    spyOn(config, "getKnownRepoInfos").mockReturnValue([]),
    spyOn(themeFile, "readCustomThemesFile").mockReturnValue(null),
  ];
  const withGit = (version: string | null) => ({ git: { ...gitCli(), gitVersion: async () => version } });
  try {
    const old = await startupProps(["bun", "codepulse", import.meta.dir], withGit("git version 1.8.3.1\n"));
    expect(old.startupMode).toEqual({
      kind: "error",
      message:
        "codepulse needs Git 2.17 or newer.\nThis machine has Git 1.8.3.1.\nUpdate Git, or put a newer one first on PATH.",
    });
    const none = await startupProps(["bun", "codepulse", import.meta.dir], withGit(null));
    expect(none.startupMode).toEqual({
      kind: "error",
      message: "Git is not installed or not on PATH.\nInstall Git, or add it to PATH.",
    });
    const fine = await startupProps(["bun", "codepulse", import.meta.dir], withGit("git version 2.17.0\n"));
    expect(fine.startupMode.kind).not.toBe("error");
  } finally {
    for (const spy of spies) spy.mockRestore();
  }
});

test("an error nothing caught goes to Debug, naming the error log, and its details to that log", () => {
  const written = spyOn(errorLog, "appendErrorLog").mockImplementation(() => {});
  try {
    const error = new Error("the parser met a line it didn't expect");
    recordUnexpectedError(error, "/logs/errors.log");
    expect(getDebugEvents().map(event => event.message)).toContain(
      "Unexpected error: the parser met a line it didn't expect. Its details are in /logs/errors.log.",
    );
    expect(written).toHaveBeenCalledWith(error, expect.objectContaining({ path: "/logs/errors.log" }));
  } finally {
    written.mockRestore();
  }
});

/** Git whose graph reads count their calls and answer at once; the rest is the command line's. */
function countingGit(over: Partial<GitPort> = {}) {
  const calls: string[] = [];
  const counts = new Map<string, number>();
  const read =
    <T,>(name: string, value: (n: number) => T) =>
    async () => {
      calls.push(name);
      counts.set(name, (counts.get(name) ?? 0) + 1);
      return value(counts.get(name) ?? 0);
    };
  const git: GitPort = {
    ...gitCli(),
    getCommits: read("getCommits", n => [makeCommit({ hash: `c${n}` })]),
    getBranches: read("getBranches", () => []),
    getRemoteUrl: read("getRemoteUrl", n => `remote ${n}`),
    getTagDetails: read("getTagDetails", () => new Map()),
    getStashList: read("getStashList", () => []),
    getWorkingTreeStatus: read("getWorkingTreeStatus", () => null),
    ...over,
  };
  return { git, calls };
}

test("the graph's first reads start before the screen: each answers its first call once, any other reads anew", async () => {
  const { git, calls } = countingGit();
  const log = { branch: "release", all: false, maxCount: 50 };
  const early = readingEarly(git, "/repo", log);
  expect(calls.sort()).toEqual(
    ["getBranches", "getCommits", "getRemoteUrl", "getStashList", "getTagDetails", "getWorkingTreeStatus"].sort(),
  );
  calls.length = 0;
  // The first load, as it asks: what was read early, no read of its own.
  expect((await early.getCommits("/repo", { ...log }))[0]?.hash).toBe("c1");
  expect(await early.getRemoteUrl("/repo")).toBe("remote 1");
  expect(calls).toEqual([]);
  // Every later call reads anew.
  expect((await early.getCommits("/repo", { ...log }))[0]?.hash).toBe("c2");
  expect(await early.getRemoteUrl("/repo")).toBe("remote 2");
  // A first call asking something else reads anew, and the early read is not kept for a later one.
  expect(await early.getBranches("/another")).toEqual([]);
  await early.getBranches("/repo");
  expect(calls).toEqual(["getCommits", "getRemoteUrl", "getBranches", "getBranches"]);
});

test("an early read that fails reports to the load that takes it, and one no load takes is no unexpected error", async () => {
  const failing = async () => {
    throw new Error("git status failed");
  };
  const early = readingEarly(countingGit({ getWorkingTreeStatus: failing, getStashList: failing }).git, "/repo", {
    all: true,
    maxCount: 200,
  });
  await expect(early.getWorkingTreeStatus("/repo")).rejects.toThrow("git status failed");
  // The stash list is never asked for: its failure would fail this test as an unhandled rejection.
  await settle();
});

test("startup reads the graph early only for a repository it opens the graph of: never for a folder that isn't one", async () => {
  const folder = mkdtempSync(join(tmpdir(), "codepulse-startup-"));
  const settings = (known: boolean): SettingsPort => ({
    ...fileSettings([], join(folder, "config.json")),
    info: () => ({ globalPath: "", globalExists: known, hasRepoOverrides: known, warnings: [] }),
    load: () => ({ config: known ? { pageSize: 50, branch: "release" } : {}, warnings: [] }),
    knownRepos: () => [],
  });
  const spies = [spyOn(themeFile, "readCustomThemesFile").mockReturnValue(null)];
  try {
    const notRepo = countingGit({ getRepoRoot: async () => null, isGitRepo: async () => false });
    const selector = await startupProps(["bun", "codepulse", folder], { git: notRepo.git, settings: settings(true) });
    expect(selector.startupMode.kind).toBe("selector");
    expect(notRepo.calls).toEqual([]);

    const repo = countingGit({ getRepoRoot: async () => folder });
    const setup = await startupProps(["bun", "codepulse", folder], { git: repo.git, settings: settings(false) });
    expect(setup.startupMode.kind).toBe("setup");
    expect(repo.calls).toEqual([]);

    const graph = await startupProps(["bun", "codepulse", folder], { git: repo.git, settings: settings(true) });
    expect(graph.startupMode.kind).toBe("graph");
    expect(repo.calls).toHaveLength(6);
    // The load the app starts with takes them: the settings' branch and page size.
    await graph.git?.getCommits(folder, { branch: "release", all: false, maxCount: 50 });
    expect(repo.calls).toHaveLength(6);
  } finally {
    for (const spy of spies) spy.mockRestore();
    await removeFolder(folder);
  }
});
