/**
 * Removing a test's folder on Windows, where a file still open can't go. A provider cache's database is the usual one:
 * the test closes it, but a fetch that was still saving opens it again a moment later, and then holds it as long as the
 * process lives (a parallel test worker runs more files after this one). So the folder is removed with `release` run
 * again before every attempt, for up to 5 s, as `rm`'s own retries wait.
 */
import { rm } from "node:fs/promises";
import { pause } from "./wait";

const RETRYABLE = new Set(["EBUSY", "EPERM", "ENOTEMPTY", "EMFILE"]);

export async function removeFolder(folder: string, release: () => void = () => {}): Promise<void> {
  const deadline = performance.now() + 5_000;
  for (;;) {
    release();
    try {
      await rm(folder, { recursive: true, force: true });
      return;
    } catch (error) {
      const code = (error as { code?: string }).code ?? "";
      if (!RETRYABLE.has(code) || performance.now() > deadline) throw error;
      // A fixed time: Windows lets go of the file in its own time.
      await pause(100);
    }
  }
}
