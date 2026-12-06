import { expect, spyOn, test } from "bun:test";
import { join } from "node:path";
import * as cacheManagement from "./adapters/cache/cache-management";
import { providerCacheStore } from "./adapters/cache/cache-store";
import { gitCli } from "./adapters/git/git-cli";
import * as config from "./adapters/settings/config";
import * as themeFile from "./adapters/settings/theme-file";
import { startupProps } from "./main";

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
