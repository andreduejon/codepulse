/**
 * A lock on a file shared by every codepulse on this machine (the settings, the Dashboard's seen times): a file beside
 * it, created only if it doesn't exist.
 */
import { closeSync, openSync, rmSync, statSync } from "node:fs";

/** A lock older than this was left by a writer that crashed: a write holds it for milliseconds. */
const STALE_LOCK_MS = 5_000;
const LOCK_RETRY_MS = 10;
const lockWait = new Int32Array(new SharedArrayBuffer(4));

/**
 * Runs `update` while this process alone holds the file's lock: two windows changing the file at once each keep the
 * other's change. A crashed writer's lock is taken over once stale; a lock still not free after twice that throws.
 */
export function withFileLock<T>(path: string, update: () => T, staleMs = STALE_LOCK_MS): T {
  const lock = `${path}.lock`;
  const deadline = Date.now() + 2 * staleMs;
  for (;;) {
    try {
      closeSync(openSync(lock, "wx", 0o600));
      break;
    } catch (err) {
      // EPERM: Windows, while another writer's lock is being removed.
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "EEXIST" && code !== "EPERM") throw err;
      if (Date.now() > deadline) throw new Error(`${lock} is held by another codepulse`);
      // shortcut: two writers finding the same stale lock may both take it; needs a crashed writer and two others in
      // the same moment. And a lock's age is its mtime against this machine's clock: on a network home with a skewed
      // clock a live lock may look stale, or a stale one live until the deadline. Upgrade to an OS file lock if either
      // ever happens.
      if (lockAge(lock) > staleMs) removeStale(lock);
      else Atomics.wait(lockWait, 0, 0, LOCK_RETRY_MS);
    }
  }
  try {
    return update();
  } finally {
    rmSync(lock, { force: true });
  }
}

/** How long ago the lock was taken; 0 once it is gone. */
function lockAge(lock: string): number {
  try {
    return Date.now() - statSync(lock).mtimeMs;
  } catch {
    return 0;
  }
}

/** Windows may refuse (EBUSY, EPERM) while another writer still holds it open: the next try sees it again. */
function removeStale(lock: string): void {
  try {
    rmSync(lock, { force: true });
  } catch {
    Atomics.wait(lockWait, 0, 0, LOCK_RETRY_MS);
  }
}
