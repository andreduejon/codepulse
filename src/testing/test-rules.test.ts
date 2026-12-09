/**
 * Rules every test keeps, so it passes on a slow runner as on a fast one:
 *
 * - It doesn't sleep a fixed time and hope the app is done: on a slow runner it isn't. It waits for what it expects with
 *   `src/testing/wait.ts` (settle, waitFor, waitForFrame), or `pause` where a fixed time is meant: a fake's own delay,
 *   time the app must see pass, or before checking that something did not happen. A line that sleeps on purpose in code
 *   under test (a script a test runs) says so: `// not a wait: <why>`.
 * - It imports no other test file: that file's tests would run again inside it, twice in a run of every file.
 * - It opens a screen with `src/testing/render.ts` and closes it with `await setup.dispose()`, which waits until it is
 *   closed: `renderer.destroy()` only starts closing, and the next test's screen meets the one still closing. A test of
 *   that closing itself says so: `// only destroyed: <why>`.
 */
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const root = resolve(import.meta.dir, "../..");
const FIXED_SLEEP = /Bun\.sleep\(|setTimeout\(\s*(?:r|res|resolve|done)\s*[,)]/;
const NOT_A_WAIT = /\/\/ not a wait: \S/;
const OPENTUI_TEST_RENDER = /import\s*\{[^}]*\btestRender\b[^}]*\}\s*from\s*"@opentui\/solid"/;
const DESTROY = /\brenderer\.destroy\(\)/;
const ONLY_DESTROYED = /\/\/ only destroyed: \S/;

function testFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) return [];
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return testFiles(path);
    return /\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

/** The helpers the tests share (tests/lifecycle-contract.ts, the preloads): they wait as the tests do. */
const helperFiles = () =>
  readdirSync(join(root, "tests"))
    .filter(name => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name))
    .map(name => join(root, "tests", name));

// This file names what it refuses.
const files = [...["src", "tests", "scripts"].flatMap(dir => testFiles(join(root, dir))), ...helperFiles()].filter(
  file => file !== import.meta.path,
);

/** Every line of a test file that matches, as `file:line`. */
function linesMatching(matches: (line: string) => boolean): string[] {
  return files.flatMap(file =>
    readFileSync(file, "utf-8")
      .split("\n")
      .flatMap((line, index) => (matches(line) ? [`${relative(root, file)}:${index + 1}`] : [])),
  );
}

test("no test or test helper sleeps a fixed time: it waits for what it expects (src/testing/wait.ts)", () => {
  expect(linesMatching(line => FIXED_SLEEP.test(line) && !NOT_A_WAIT.test(line))).toEqual([]);
});

test("a test opens a screen with src/testing/render.ts, which closes what it leaves open", () => {
  const imports = files.flatMap(file =>
    OPENTUI_TEST_RENDER.test(readFileSync(file, "utf-8")) ? [relative(root, file)] : [],
  );
  expect(imports).toEqual([]);
});

test("a test closes a screen with await setup.dispose(), not renderer.destroy(), which doesn't wait", () => {
  expect(linesMatching(line => DESTROY.test(line) && !ONLY_DESTROYED.test(line))).toEqual([]);
});

test("a test removes a folder with removeFolder, which gives Windows up to 5 s to let go of it", () => {
  // Windows keeps a file locked a moment after the process or database that used it is done; ARM64 took over a second.
  // Bun's rm and rmSync ignore maxRetries and fail at once, so a recursive rm in a test is refused.
  expect(linesMatching(line => /\b(?:rm|rmSync)\([^)]*\brecursive\b|\bmaxRetries\b/.test(line))).toEqual([]);
});

test("no test imports another test file: its tests would run again inside the one importing it", () => {
  // Any line naming one: Biome wraps a long import over several lines, its `from` on the last.
  const imports = linesMatching(line =>
    /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\(\s*)["'][^"']*\.test(?:\.tsx?)?["']/.test(line),
  );
  expect(imports).toEqual([]);
});
