/**
 * Tests don't sleep a fixed time and hope the app is done: on a slow runner it isn't, and the test fails now and then.
 * They wait for what they expect with `src/testing/wait.ts` (settle, waitFor, waitForFrame), or `pause` where a fixed time
 * is meant: a fake's own delay, time the app must see pass, or before checking that something did not happen. A line
 * that sleeps on purpose in code under test (a script a test runs) says so: `// not a wait: <why>`.
 */
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const root = resolve(import.meta.dir, "../..");
const FIXED_SLEEP = /Bun\.sleep\(|setTimeout\(\s*(?:r|res|resolve|done)\s*[,)]/;
const NOT_A_WAIT = /\/\/ not a wait: \S/;

function testFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) return [];
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return testFiles(path);
    return /\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

test("no test sleeps a fixed time: it waits for what it expects (src/testing/wait.ts)", () => {
  const sleeps = ["src", "tests", "scripts"].flatMap(dir =>
    testFiles(join(root, dir)).flatMap(file =>
      readFileSync(file, "utf-8")
        .split("\n")
        .flatMap((line, index) =>
          FIXED_SLEEP.test(line) && !NOT_A_WAIT.test(line) ? [`${relative(root, file)}:${index + 1}`] : [],
        ),
    ),
  );
  expect(sleeps).toEqual([]);
});
