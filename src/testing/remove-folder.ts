/**
 * Removing a test's folder on Windows, where a file still open can't go. A provider cache's database is the usual one:
 * the test closes it, but a fetch that was still saving opens it again a moment later, and then holds it as long as the
 * process lives (a parallel test worker runs more files after this one). So the folder is removed with `release` run
 * again before every attempt, for up to 5 s. Every test removes its folders with this, never `rm` with `maxRetries`:
 * Bun ignores those and fails at once.
 */
import { removeFolder as remove } from "../adapters/system/remove-folder";

export function removeFolder(folder: string, release: () => void = () => {}): Promise<void> {
  return remove(folder, { release });
}
