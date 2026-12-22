/**
 * When each repository's Dashboard was last left: one small file per repository in the cache folder,
 * `dashboard-seen/<hash>.json` with `{ "newest": <ms>, "left": <ms> }`. The Dashboard draws its "since you last looked"
 * line there. A file of its own, replaced whole under its lock, so two windows never lose each other's, and one left
 * with older events never sets the newest seen back.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { debugError } from "../../core/banner";
import { type DashboardSeen, seenTime } from "../../core/dashboard/events";
import { folderKey } from "../../core/paths";
import { replaceFile, withFileLock } from "../file-lock";

const FOLDER = "dashboard-seen";

/**
 * The repository's file: named by its real path, as the cache keys it (one opened through a link is the same), the
 * way the platform compares paths (on Windows any case).
 */
function fileOf(root: string, repoPath: string): string {
  let path = resolve(repoPath);
  try {
    path = realpathSync(path);
  } catch {}
  const key = folderKey(path, process.platform === "win32");
  return join(root, FOLDER, `${createHash("sha256").update(key).digest("hex")}.json`);
}

/** When `repoPath`'s Dashboard was last left; null before the first time. */
export function readSeen(root: string, repoPath: string): DashboardSeen | null {
  return readFile(fileOf(root, repoPath));
}

function readFile(file: string): DashboardSeen | null {
  try {
    const { newest, left } = JSON.parse(readFileSync(file, "utf8")) ?? {};
    return Number.isFinite(newest) && Number.isFinite(left) ? { newest, left } : null;
  } catch {
    // None yet, or unreadable: nothing was seen, so no line.
    return null;
  }
}

/**
 * `repoPath`'s Dashboard was left: the newest seen and the latest left, of this and what another window saved. A write
 * that fails only costs the line.
 */
export function writeSeen(root: string, repoPath: string, seen: DashboardSeen): void {
  const file = fileOf(root, repoPath);
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    mkdirSync(join(root, FOLDER), { recursive: true, mode: 0o700 });
    withFileLock(
      file,
      () => {
        const stored = readFile(file);
        const newest = Math.max(seen.newest, seenTime(stored?.newest ?? seen.newest, seen.left));
        const left = Math.max(seen.left, seenTime(stored?.left ?? seen.left, seen.left));
        writeFileSync(tmp, JSON.stringify({ newest, left }), { mode: 0o600 });
        replaceFile(tmp, file);
      },
      { waitMs: 200 },
    );
  } catch (error) {
    try {
      rmSync(tmp, { force: true });
    } catch {}
    debugError("Dashboard", error);
  }
}
