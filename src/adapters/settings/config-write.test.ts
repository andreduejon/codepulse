import { afterAll, expect, spyOn, test } from "bun:test";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clearDebugEvents, getDebugEvents } from "../../core/debug-events";
import { jenkinsProvider } from "../../core/jenkins/definition";
import { openShiftProvider } from "../../core/openshift/definition";
import { defaultConfig } from "../../core/settings/config";
import { settingsChanges } from "../../core/settings/provider-section";
import { sonarProvider } from "../../core/sonar/definition";
import { removeFolder } from "../../testing/remove-folder";
import * as fileLock from "../file-lock";
import * as config from "./config";
import { backfillRepoConfig, removeRepoConfig, writeConfig } from "./config-write";

const root = mkdtempSync(join(tmpdir(), "codepulse-config-write-"));
afterAll(() => removeFolder(root));

/** Enough writes that the two writers overlap, though one starts a moment later. */
const COUNT = 300;
const reposIn = (path: string) => Object.keys(JSON.parse(readFileSync(path, "utf-8")).repos ?? {});

/** A codepulse writing `count` repositories' settings, and removing every fourth again. */
const writer = (configPath: string, name: string, count: number) =>
  Bun.spawn(
    [
      process.execPath,
      "-e",
      `const { writeConfig, removeRepoConfig } = await import(${JSON.stringify(join(import.meta.dir, "config-write.ts"))});
      const { getDebugEvents } = await import(${JSON.stringify(join(import.meta.dir, "../../core/debug-events.ts"))});
      // A failed write says why: its error goes to Debug.
      const fail = code => { console.error(JSON.stringify(getDebugEvents())); process.exit(code); };
      for (let i = 0; i < ${count}; i++) {
        const repo = ${JSON.stringify(join(root, name))} + "-" + i;
        if (!writeConfig({ pageSize: 200 }, repo, ${JSON.stringify(configPath)})) fail(2);
        if (i % 4 === 3 && !removeRepoConfig(repo, ${JSON.stringify(configPath)})) fail(3);
      }`,
    ],
    { stdout: "ignore", stderr: "inherit" },
  );

test("two codepulse writing the settings at once each keep the other's changes, removals included", async () => {
  const configPath = join(root, "two-writers", "config.json");
  const writers = [writer(configPath, "a", COUNT), writer(configPath, "b", COUNT)];
  expect(await Promise.all(writers.map(w => w.exited))).toEqual([0, 0]);
  const expected = ["a", "b"].flatMap(name =>
    Array.from({ length: COUNT }, (_, i) => i).flatMap(i => (i % 4 === 3 ? [] : [join(root, `${name}-${i}`)])),
  );
  expect(reposIn(configPath).toSorted()).toEqual(expected.toSorted());
  expect(existsSync(`${configPath}.lock`)).toBe(false);
}, 30_000);

test("a lock left by a writer that crashed doesn't keep the settings from being written", () => {
  const configPath = join(root, "stale.json");
  const repo = join(root, "stale-repo");
  writeFileSync(`${configPath}.lock`, "");
  const minuteAgo = new Date(Date.now() - 60_000);
  utimesSync(`${configPath}.lock`, minuteAgo, minuteAgo);
  expect(writeConfig({ pageSize: 200 }, repo, configPath)).toBe(true);
  expect(reposIn(configPath)).toEqual([repo]);
  expect(existsSync(`${configPath}.lock`)).toBe(false);
  writeFileSync(`${configPath}.lock`, "");
  utimesSync(`${configPath}.lock`, minuteAgo, minuteAgo);
  expect(removeRepoConfig(repo, configPath)).toBe(true);
  expect(reposIn(configPath)).toEqual([]);
});

// A file link on Windows needs Developer Mode or an administrator.
test.skipIf(process.platform === "win32")(
  "a settings file that is a link stays a link: the file it points to is written",
  () => {
    const real = join(root, "dotfiles", "config.json");
    const link = join(root, "linked.json");
    mkdirSync(join(root, "dotfiles"));
    writeFileSync(real, "{}");
    symlinkSync(real, link);
    const repo = join(root, "linked-repo");
    expect(writeConfig({ pageSize: 200 }, repo, link)).toBe(true);
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(reposIn(real)).toEqual([repo]);
    expect(removeRepoConfig(repo, link)).toBe(true);
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    expect(reposIn(real)).toEqual([]);
  },
);

test.skipIf(process.platform === "win32")(
  "a settings file linking to a missing file stays a link: the save fails",
  () => {
    const link = join(root, "dangling.json");
    symlinkSync(join(root, "missing", "config.json"), link);
    expect(writeConfig({ pageSize: 200 }, join(root, "dangling-repo"), link)).toBe(false);
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
  },
);

test("a backfill that finds nothing missing once it holds the lock leaves the file as it is", () => {
  const configPath = join(root, "backfilled.json");
  const content = '{"repos":{}}';
  writeFileSync(configPath, content);
  // Missing as first read; another window wrote it before the lock was taken.
  const load = spyOn(config, "loadConfig")
    .mockImplementationOnce(() => ({ config: {}, warnings: [] }))
    .mockImplementation(() => ({ config: defaultConfig(), warnings: [] }));
  try {
    backfillRepoConfig(join(root, "backfilled-repo"), configPath);
    expect(load).toHaveBeenCalledTimes(2);
  } finally {
    load.mockRestore();
  }
  expect(readFileSync(configPath, "utf-8")).toBe(content);
});

test("a backfilled file is backfilled again without the lock nor a write; a setting removed since is written again", () => {
  const configPath = join(root, "backfilled-twice.json");
  const repo = join(root, "backfilled-twice-repo");
  // OpenShift and Sonar write an empty address, which reads back as unset.
  const providers = [openShiftProvider, sonarProvider];
  backfillRepoConfig(repo, configPath, providers);
  const written = readFileSync(configPath, "utf-8");
  const { ino } = statSync(configPath);
  const lock = spyOn(fileLock, "withFileLock");
  try {
    backfillRepoConfig(repo, configPath, providers);
    expect(lock).not.toHaveBeenCalled();
    expect(statSync(configPath).ino).toBe(ino);
    expect(readFileSync(configPath, "utf-8")).toBe(written);

    const document = JSON.parse(written);
    delete document.repos[repo].theme;
    delete document.repos[repo].providers.sonar.url;
    writeFileSync(configPath, JSON.stringify(document));
    backfillRepoConfig(repo, configPath, providers);
    expect(lock).toHaveBeenCalledTimes(1);
  } finally {
    lock.mockRestore();
  }
  const entry = JSON.parse(readFileSync(configPath, "utf-8")).repos[repo];
  expect(entry.theme).toBe(defaultConfig().theme);
  expect(entry.providers.sonar.url).toBe("");
});

test("a backfill keeps a value the app refused, for its owner to correct, and adds only what is missing", () => {
  const configPath = join(root, "refused.json");
  const repo = join(root, "refused-repo");
  writeFileSync(
    configPath,
    JSON.stringify({ repos: { [repo]: { pageSize: "450", providers: { jenkins: { cacheLimit: "lots" } } } } }),
  );
  backfillRepoConfig(repo, configPath, [jenkinsProvider]);
  const entry = JSON.parse(readFileSync(configPath, "utf-8")).repos[repo];
  expect(entry.pageSize).toBe("450");
  expect(entry.providers.jenkins.cacheLimit).toBe("lots");
  expect(entry.theme).toBe(defaultConfig().theme);
  expect(entry.providers.jenkins.enabled).toBe(jenkinsProvider.settings.defaults.enabled);
});

test("a write that fails goes to Debug, not over the screen, and says false", () => {
  const configPath = join(root, "broken.json");
  writeFileSync(configPath, "{ not json");
  const printed = spyOn(console, "error");
  clearDebugEvents();
  try {
    expect(writeConfig({ pageSize: 200 }, join(root, "broken-repo"), configPath)).toBe(false);
    expect(printed).not.toHaveBeenCalled();
    expect(getDebugEvents().map(event => event.message)).toEqual([
      expect.stringContaining(`failed to write config to ${configPath}`),
    ]);
  } finally {
    printed.mockRestore();
    clearDebugEvents();
  }
  expect(readFileSync(configPath, "utf-8")).toBe("{ not json");
});

test("two windows changing one list from the same read keep each other's additions and removals", () => {
  const configPath = join(root, "two-windows.json");
  const repo = join(root, "two-windows-repo");
  const namespaces = () => JSON.parse(readFileSync(configPath, "utf-8")).repos[repo].providers.openshift.namespaces;
  const read = { namespaces: ["dev", "old"] };
  const save = (next: string[]) =>
    writeConfig({ providers: { openshift: settingsChanges(read, { namespaces: next }) } }, repo, configPath);
  expect(writeConfig({ providers: { openshift: read } }, repo, configPath)).toBe(true);
  // Each window read [dev, old]: one adds test, the other prod, then the first removes old.
  expect(save(["dev", "old", "test"])).toBe(true);
  expect(save(["dev", "old", "prod"])).toBe(true);
  expect(namespaces()).toEqual(["dev", "old", "test", "prod"]);
  expect(save(["dev"])).toBe(true);
  expect(namespaces()).toEqual(["dev", "test", "prod"]);
});

test("a list the file doesn't have yet is written whole: the defaults a window showed in it stay", () => {
  const configPath = join(root, "no-list.json");
  const repo = join(root, "no-list-repo");
  const read = { autoScanBranches: ["main", "master"] };
  const changes = settingsChanges(read, { autoScanBranches: ["main", "master", "develop"] });
  expect(writeConfig({ providers: { snyk: changes } }, repo, configPath)).toBe(true);
  const saved = JSON.parse(readFileSync(configPath, "utf-8")).repos[repo].providers.snyk.autoScanBranches;
  expect(saved).toEqual(["main", "master", "develop"]);
});
