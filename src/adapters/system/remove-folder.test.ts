import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";

const src = resolve(import.meta.dir, "../..");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

test("the app removes a folder through removeFolder, which gives Windows time to let go of a file", () => {
  // Bun's rm fails at once on a file still open (a Snyk scan's checkout, a tool that just ended): the folder would stay.
  const recursive = /\b(?:rm|rmSync)\([^)]*\brecursive\b/;
  const found = sourceFiles(src).flatMap(path =>
    readFileSync(path, "utf8")
      .split("\n")
      .flatMap((line, index) =>
        recursive.test(line) ? [`${relative(src, path).replaceAll("\\", "/")}:${index + 1}`] : [],
      ),
  );
  expect(found).toEqual(["adapters/system/remove-folder.ts:25"]);
});
