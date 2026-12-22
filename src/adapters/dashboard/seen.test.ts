import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeFolder } from "../../testing/remove-folder";
import { readSeen, writeSeen } from "./seen";

const seen = (time: number) => ({ newest: time - 1, left: time });

test("when each repository's Dashboard was last left is kept per repository, and nothing before the first time", async () => {
  const root = mkdtempSync(join(tmpdir(), "codepulse-seen-"));
  try {
    expect(readSeen(root, "/repo/shop")).toBeNull();
    writeSeen(root, "/repo/shop", seen(1000));
    writeSeen(root, "/repo/web", seen(2000));
    writeSeen(root, "/repo/shop", seen(3000));
    expect(readSeen(root, "/repo/shop")).toEqual(seen(3000));
    expect(readSeen(root, "/repo/web")).toEqual(seen(2000));
    // A file of its own each, in the cache folder's `dashboard-seen`, readable by the user only.
    const files = readdirSync(join(root, "dashboard-seen"));
    expect(files).toHaveLength(2);
    if (process.platform !== "win32")
      expect(statSync(join(root, "dashboard-seen", files[0] ?? "")).mode & 0o777).toBe(0o600);
    // A file it can't read is no time.
    writeFileSync(join(root, "dashboard-seen", files[0] ?? ""), "{ not json");
    writeFileSync(join(root, "dashboard-seen", files[1] ?? ""), '{ "left": 5 }');
    expect([readSeen(root, "/repo/shop"), readSeen(root, "/repo/web")]).toEqual([null, null]);
    // A folder it can't write to (a file is in its way) only costs the line.
    writeFileSync(join(root, "file"), "");
    expect(() => writeSeen(join(root, "file", "cache"), "/repo/shop", seen(1))).not.toThrow();
    expect(readSeen(join(root, "file", "cache"), "/repo/shop")).toBeNull();
  } finally {
    await removeFolder(root);
  }
});

test("a repository opened through a link is the same repository", async () => {
  const root = mkdtempSync(join(tmpdir(), "codepulse-seen-"));
  try {
    const repo = join(root, "shop");
    const link = join(root, "link");
    mkdirSync(repo);
    symlinkSync(repo, link, process.platform === "win32" ? "junction" : "dir");
    writeSeen(join(root, "cache"), link, seen(1000));
    expect(readSeen(join(root, "cache"), repo)).toEqual(seen(1000));
  } finally {
    await removeFolder(root);
  }
});

test("a window left with older events never sets the newest seen back: the newest and the latest left are kept", async () => {
  const root = mkdtempSync(join(tmpdir(), "codepulse-seen-"));
  try {
    writeSeen(root, "/repo/shop", { newest: 30, left: 100 });
    writeSeen(root, "/repo/shop", { newest: 20, left: 110 });
    expect(readSeen(root, "/repo/shop")).toEqual({ newest: 30, left: 110 });
  } finally {
    await removeFolder(root);
  }
});

test("a time saved from a clock far ahead (an older codepulse) gives way to the time of leaving", async () => {
  const root = mkdtempSync(join(tmpdir(), "codepulse-seen-"));
  try {
    const now = Date.now();
    writeSeen(root, "/repo/shop", { newest: now + 86_400_000, left: now });
    writeSeen(root, "/repo/shop", { newest: now - 1, left: now + 1 });
    expect(readSeen(root, "/repo/shop")).toEqual({ newest: now + 1, left: now + 1 });
    // So does a time of leaving saved from a clock far ahead: the line would show a date to come.
    writeSeen(root, "/repo/web", { newest: now, left: now + 86_400_000 });
    writeSeen(root, "/repo/web", { newest: now, left: now + 1 });
    expect(readSeen(root, "/repo/web")).toEqual({ newest: now, left: now + 1 });
  } finally {
    await removeFolder(root);
  }
});

test("two windows on the same repository leaving at once keep the newest of both", async () => {
  const root = mkdtempSync(join(tmpdir(), "codepulse-seen-"));
  try {
    // One window's times are odd, the other's even: the file ends with the newest of all, whichever wrote last.
    const writer = (start: number) =>
      Bun.spawn(
        [
          process.execPath,
          "-e",
          `const { writeSeen } = await import(${JSON.stringify(join(import.meta.dir, "seen.ts"))});
           for (let i = ${start}; i < 400; i += 2) writeSeen(${JSON.stringify(root)}, "/repo/shop", { newest: i, left: i });`,
        ],
        { stdout: "ignore", stderr: "inherit" },
      ).exited;
    expect(await Promise.all([writer(0), writer(1)])).toEqual([0, 0]);
    expect(readSeen(root, "/repo/shop")).toEqual({ newest: 399, left: 399 });
  } finally {
    await removeFolder(root);
  }
});

test("two windows leaving their Dashboards at once lose none of each other's times", async () => {
  const root = mkdtempSync(join(tmpdir(), "codepulse-seen-"));
  try {
    const writer = (name: string) =>
      Bun.spawn(
        [
          process.execPath,
          "-e",
          `const { writeSeen } = await import(${JSON.stringify(join(import.meta.dir, "seen.ts"))});
           for (let i = 0; i < 50; i++) writeSeen(${JSON.stringify(root)}, "/repo/${name}-" + i, { newest: i, left: i });`,
        ],
        { stdout: "ignore", stderr: "inherit" },
      ).exited;
    expect(await Promise.all([writer("a"), writer("b")])).toEqual([0, 0]);
    for (const name of ["a", "b"])
      for (let i = 0; i < 50; i++) expect(readSeen(root, `/repo/${name}-${i}`)).toEqual({ newest: i, left: i });
  } finally {
    await removeFolder(root);
  }
});

test("a seen time whose file another window holds locked gives up at once: the Dashboard isn't kept waiting", async () => {
  const root = mkdtempSync(join(tmpdir(), "codepulse-seen-"));
  try {
    writeSeen(root, "/repo/shop", seen(1000));
    const [file] = readdirSync(join(root, "dashboard-seen"));
    writeFileSync(join(root, "dashboard-seen", `${file}.lock`), "");
    const started = Date.now();
    writeSeen(root, "/repo/shop", seen(2000));
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(readSeen(root, "/repo/shop")).toEqual(seen(1000));
  } finally {
    await removeFolder(root);
  }
});
