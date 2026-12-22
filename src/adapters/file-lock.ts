/**
 * A lock on a file shared by every codepulse on this machine (the settings, the Dashboard's seen times): a file beside
 * it, created only if it doesn't exist.
 */
import { closeSync, openSync, rmSync, statSync } from "node:fs";

/**
 * A lock older than this was left by a writer that crashed: a write holds it for milliseconds. One taken further ahead
 * than this (a clock ahead) is stale too: it would never age.
 */
const STALE_LOCK_MS = 5_000;
const LOCK_RETRY_MS = 10;
const lockWait = new Int32Array(new SharedArrayBuffer(4));

/**
 * Runs `update` while this process alone holds the file's lock: two windows changing the file at once each keep the
 * other's change. A crashed writer's lock is taken over once stale; a lock still not free after `waitMs` throws. The
 * wait blocks the thread: a write nothing waits for gives a short one.
 */
export function withFileLock<T>(path: string, update: () => T, { waitMs = 2 * STALE_LOCK_MS } = {}): T {
  const lock = `${path}.lock`;
  const deadline = Date.now() + waitMs;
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
      // the same moment. And a lock's age is its mtime against this machine's clock: on a network home with a clock
      // skewed by more than STALE_LOCK_MS a live lock looks stale. Upgrade to an OS file lock if either ever happens.
      const stale = Math.abs(lockAge(lock)) > STALE_LOCK_MS;
      if (!stale || !removeLock(lock)) Atomics.wait(lockWait, 0, 0, LOCK_RETRY_MS);
    }
  }
  try {
    return update();
  } finally {
    // Still refused: the change is made, and the lock goes stale.
    for (let tries = 0; tries < 10 && !removeLock(lock); tries++) Atomics.wait(lockWait, 0, 0, LOCK_RETRY_MS);
  }
}

/** How long ago the lock was taken, negative when ahead of this clock; 0 once it is gone. */
function lockAge(lock: string): number {
  try {
    return Date.now() - statSync(lock).mtimeMs;
  } catch {
    return 0;
  }
}

/** Removes the lock: false while Windows refuses (EBUSY, EPERM), another writer still holding it open. */
function removeLock(lock: string): boolean {
  try {
    rmSync(lock, { force: true });
    return true;
  } catch {
    return false;
  }
}
