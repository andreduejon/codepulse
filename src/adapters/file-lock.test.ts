import { expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import { existsSync, mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeFolder } from "../testing/remove-folder";
import { replaceFile, withFileLock } from "./file-lock";

async function inFolder(run: (file: string) => void) {
  const root = mkdtempSync(join(tmpdir(), "codepulse-lock-"));
  try {
    run(join(root, "config.json"));
  } finally {
    await removeFolder(root);
  }
}

test("a lock that never frees gives up at its deadline, without running the change", () =>
  inFolder(file => {
    // Just taken: a live writer's that never ends.
    writeFileSync(`${file}.lock`, "");
    let ran = false;
    const started = Date.now();
    expect(() =>
      withFileLock(
        file,
        () => {
          ran = true;
        },
        { waitMs: 100 },
      ),
    ).toThrow("is held by another codepulse");
    expect(ran).toBe(false);
    expect(Date.now() - started).toBeLessThan(2_000);
  }));

test("a lock taken in the future (a clock ahead) is stale at once: it would never age", () =>
  inFolder(file => {
    writeFileSync(`${file}.lock`, "");
    const later = new Date(Date.now() + 60_000);
    utimesSync(`${file}.lock`, later, later);
    expect(withFileLock(file, () => "ran", { waitMs: 100 })).toBe("ran");
    expect(existsSync(`${file}.lock`)).toBe(false);
  }));

test("a lock Windows won't remove yet (EBUSY) doesn't fail the change already made", () =>
  inFolder(file => {
    const busy = Object.assign(new Error("busy"), { code: "EBUSY" });
    const rm = spyOn(fs, "rmSync").mockImplementation(() => {
      throw busy;
    });
    try {
      expect(withFileLock(file, () => "ran")).toBe("ran");
      expect(rm).toHaveBeenCalled();
    } finally {
      rm.mockRestore();
    }
  }));

test("a rename Windows refuses for a moment (a scanner holding the file) is tried again, another error is not", () =>
  inFolder(file => {
    writeFileSync(`${file}.tmp`, "new");
    let refusals = 3;
    const refusing = (from: string, to: string) => {
      if (refusals-- > 0) throw Object.assign(new Error("operation not permitted"), { code: "EPERM" });
      fs.renameSync(from, to);
    };
    replaceFile(`${file}.tmp`, file, refusing);
    expect(fs.readFileSync(file, "utf-8")).toBe("new");
    expect(existsSync(`${file}.tmp`)).toBe(false);
    const missing = () => {
      throw Object.assign(new Error("no such file"), { code: "ENOENT" });
    };
    let calls = 0;
    expect(() =>
      replaceFile(`${file}.tmp`, file, (from, to) => {
        calls++;
        missing();
        fs.renameSync(from, to);
      }),
    ).toThrow("no such file");
    expect(calls).toBe(1);
  }));
