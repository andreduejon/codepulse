import { expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { removeFolder } from "../../testing/remove-folder";
import { readSeen, writeSeen } from "./seen";

test("when each repository's Dashboard was last left is kept per repository, and nothing before the first time", async () => {
  const root = mkdtempSync(join(tmpdir(), "codepulse-seen-"));
  try {
    expect(readSeen(root, "/repo/shop")).toBeNull();
    writeSeen(root, "/repo/shop", 1000);
    writeSeen(root, "/repo/web", 2000);
    writeSeen(root, "/repo/shop", 3000);
    expect(readSeen(root, "/repo/shop")).toBe(3000);
    expect(readSeen(root, "/repo/web")).toBe(2000);
    // A folder it can't write to (a file is in its way) only costs the line.
    writeFileSync(join(root, "file"), "");
    expect(() => writeSeen(join(root, "file", "cache"), "/repo/shop", 1)).not.toThrow();
    expect(readSeen(join(root, "file", "cache"), "/repo/shop")).toBeNull();
  } finally {
    await removeFolder(root);
  }
});
