import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeFolder } from "../../testing/remove-folder";
import { removeRepoConfig, writeConfig } from "./config-write";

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
      for (let i = 0; i < ${count}; i++) {
        const repo = ${JSON.stringify(join(root, name))} + "-" + i;
        if (!writeConfig({ pageSize: 200 }, repo, ${JSON.stringify(configPath)})) process.exit(2);
        if (i % 4 === 3 && !removeRepoConfig(repo, ${JSON.stringify(configPath)})) process.exit(3);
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
