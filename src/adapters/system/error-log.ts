import { appendFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { redactDebugValue } from "../../core/debug-events";
import { storageRoot } from "./storage-path";

/** The file keeps the newest of what it holds up to this size: enough for many errors, never a growing file. */
export const ERROR_LOG_MAX_BYTES = 100_000;

/** Where an unexpected error's details go: in the cache folder, beside the cache. */
export const errorLogPath = (): string => join(storageRoot("cache"), "errors.log");

/**
 * An unexpected error (one nothing caught), written to the error log with its time, codepulse's version and the
 * platform, its stack when it has one. Tokens and passwords in it are hidden, as in Debug. Past the size the newest
 * part stays. Writing it never throws: an error log that fails must not fail the app.
 */
export function appendErrorLog(
  error: unknown,
  options: { version: string; path?: string; now?: Date; maxBytes?: number },
): void {
  const path = options.path ?? errorLogPath();
  const maxBytes = options.maxBytes ?? ERROR_LOG_MAX_BYTES;
  const what = error instanceof Error ? (error.stack ?? `${error.name}: ${error.message}`) : String(error);
  const entry = `${(options.now ?? new Date()).toISOString()} codepulse ${options.version} ${process.platform}-${process.arch}\n${redactDebugValue(what)}\n\n`;
  try {
    mkdirSync(dirname(path), { recursive: true });
    const size = (() => {
      try {
        return statSync(path).size;
      } catch {
        return 0;
      }
    })();
    if (size + entry.length <= maxBytes) {
      appendFileSync(path, entry);
      return;
    }
    // Too big: the newest part, from the start of an entry, then this one.
    const kept = (readFileSync(path, "utf8") + entry).slice(-maxBytes);
    const start = kept.indexOf("\n\n");
    writeFileSync(path, start >= 0 && start + 2 < kept.length ? kept.slice(start + 2) : entry.slice(-maxBytes));
  } catch {}
}
