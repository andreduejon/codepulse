/**
 * When each repository's Dashboard was last left: one small file beside the cache, `{ "<repository>": <ms> }`. The
 * Dashboard draws its "since you last looked" line there.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { debugError } from "../../core/banner";

const FILE = "dashboard-seen.json";

function readAll(root: string): Record<string, number> {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(root, FILE), "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, number>) : {};
  } catch {
    // None yet, or unreadable: nothing was seen, so no line.
    return {};
  }
}

/** When `repoPath`'s Dashboard was last left; null before the first time. */
export function readSeen(root: string, repoPath: string): number | null {
  const time = readAll(root)[resolve(repoPath)];
  return typeof time === "number" && Number.isFinite(time) ? time : null;
}

/** `repoPath`'s Dashboard was left at `time`. A write that fails only costs the line. */
export function writeSeen(root: string, repoPath: string, time: number): void {
  try {
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, FILE), JSON.stringify({ ...readAll(root), [resolve(repoPath)]: time }));
  } catch (error) {
    debugError("Dashboard", error);
  }
}
