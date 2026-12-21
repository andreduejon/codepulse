import { expect, test } from "bun:test";
import { mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeFolder } from "../testing/remove-folder";
import { withFileLock } from "./file-lock";

test("a lock that never frees gives up at its deadline, without running the change", async () => {
  const root = mkdtempSync(join(tmpdir(), "codepulse-lock-"));
  try {
    const file = join(root, "config.json");
    // Taken in the future (a clock ahead): never stale, as a live writer's that never ends.
    writeFileSync(`${file}.lock`, "");
    const later = new Date(Date.now() + 60_000);
    utimesSync(`${file}.lock`, later, later);
    let ran = false;
    const started = Date.now();
    expect(() =>
      withFileLock(
        file,
        () => {
          ran = true;
        },
        100,
      ),
    ).toThrow("is held by another codepulse");
    expect(ran).toBe(false);
    expect(Date.now() - started).toBeLessThan(2_000);
  } finally {
    await removeFolder(root);
  }
});
