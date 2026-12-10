/**
 * Removing a folder on Windows, where a file still open can't go: a process that just ended (or was killed) holds its
 * working folder a moment longer, and a cache's database can be opened again by a fetch that was still saving. Bun's
 * `rm` ignores Node's `maxRetries` and fails at once, so the retries are here: `release` runs again before every
 * attempt, for up to `timeoutMs`.
 */
import { rm } from "node:fs/promises";

const RETRYABLE = new Set(["EBUSY", "EPERM", "ENOTEMPTY", "EMFILE"]);
const RETRY_DELAY_MS = 100;

export interface RemoveFolderOptions {
  /** Runs before every attempt: closes what may hold a file in the folder. */
  release?: () => void;
  /** How long Windows gets to let go of the folder. */
  timeoutMs?: number;
}

export async function removeFolder(folder: string, options: RemoveFolderOptions = {}): Promise<void> {
  const { release = () => {}, timeoutMs = 5_000 } = options;
  const deadline = performance.now() + timeoutMs;
  for (;;) {
    release();
    try {
      await rm(folder, { recursive: true, force: true });
      return;
    } catch (error) {
      const code = (error as { code?: string }).code ?? "";
      if (!RETRYABLE.has(code) || performance.now() > deadline) throw error;
      await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS));
    }
  }
}
