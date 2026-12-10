/** core/paths.ts answers as the runtime's path module does, for the paths Snyk reports and more. */
import { expect, test } from "bun:test";
import { posix, win32 } from "node:path";
import { lastName, posixDirname, posixNormalize, samePath, windowsRoot } from "./paths";

const samples = [
  "",
  ".",
  "..",
  "/",
  "//",
  "a",
  "a/",
  "a//b",
  "./a",
  "a/./b",
  "a/../b",
  "../a",
  "a/b/..",
  "/a/../..",
  "a/b/../../..",
  "package.json",
  "services/api/pom.xml",
  "services//api/./pom.xml/",
  "/abs/path",
  "C:\\x",
  "C:",
  "C:/x",
  "c:x",
  "\\\\server\\share\\x",
  "//server/share/x",
  "\\x",
  "/x",
  "name with spaces/file",
  "a/b/c/",
  "...",
  ".a/.b",
  "//a",
  "///a//b",
  "a///",
  "/a/",
  "a/b//c//",
  ".//a",
];

test("normalize and dirname match POSIX", () => {
  for (const sample of samples) {
    expect([sample, posixNormalize(sample)]).toEqual([sample, posix.normalize(sample)]);
    expect([sample, posixDirname(sample)]).toEqual([sample, posix.dirname(sample)]);
  }
});

test("a Windows root is found where Windows sees one", () => {
  for (const sample of samples) {
    expect([sample, windowsRoot(sample) !== ""]).toEqual([sample, win32.parse(sample).root !== ""]);
  }
});

test("samePath compares folders as the runtime's resolve does", () => {
  const posixPaths = ["/code/shop", "/code/shop/", "/code//shop", "/code/./shop", "/code/x/../shop", "/code/Shop", "/"];
  for (const a of posixPaths)
    for (const b of posixPaths) expect(samePath(a, b, false), `${a} ${b}`).toBe(posix.resolve(a) === posix.resolve(b));
  const windowsPaths = [
    "C:\\code\\shop",
    "C:/code/shop",
    "c:\\Code\\Shop\\",
    "C:\\code\\x\\..\\shop",
    "D:\\code\\shop",
    "C:\\",
  ];
  const key = (path: string) => win32.resolve(path).toLowerCase();
  for (const a of windowsPaths)
    for (const b of windowsPaths) expect(samePath(a, b, true), `${a} ${b}`).toBe(key(a) === key(b));
  expect(samePath("\\\\server\\share\\shop", "//server/share/shop", true)).toBe(true);
  expect(samePath("//server//share/repo", "//server/share/repo", true)).toBe(true);
  expect(samePath("//server/share/repo", "//server/other/repo", true)).toBe(false);
});

test("lastName is a path's last name as the runtime's basename reads it", () => {
  for (const path of ["/code/shop", "/code/shop/", "/work/team\\repo", "shop", "C:\\code\\shop", "C:/code/shop/"]) {
    expect(lastName(path, false), path).toBe(posix.basename(path));
    expect(lastName(path, true), path).toBe(win32.basename(path));
  }
});
