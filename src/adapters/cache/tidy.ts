/** Moving an older codepulse's rows into the compact layout, and giving the file's free space back. */
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  DEFAULT_PROVIDER_CACHE_ROOT,
  isCacheBusy,
  type ProviderCacheRegistry,
  providerCacheRegistry,
} from "./registry";
import { adoptLegacy, type LegacyRow } from "./schema";

/**
 * What `tidyProviderCache` moves in one transaction: up to 8 old rows, fewer when they are large (a Snyk scan can be
 * 4 MB), so the write lock is held a few milliseconds at a time.
 */
const TIDY_SLICE_ROWS = 8;
const TIDY_SLICE_BYTES = 1024 * 1024;
/** Free pages worth giving back: over 1 MB, and over a quarter of the file. */
const TIDY_FREE_BYTES = 1024 * 1024;
/** Free pages given back at a time, with a pause between. */
const TIDY_VACUUM_PAGES = 256;

/**
 * Moves the rows an older codepulse wrote into the compact layout, a few at a time with a pause between (the app runs it
 * after its first frame), then gives the file's free space back: once with a VACUUM, which also turns on giving it back
 * a few pages at a time, and after that so. A user's 56 MB cache came to 5.9 MB. It stops when the cache is suspended
 * (the cache screen), when another codepulse holds the write lock, or when there is no cache file; the next start goes
 * on from there. Returns how many rows it moved.
 */
export async function tidyProviderCache(
  root = DEFAULT_PROVIDER_CACHE_ROOT,
  registry: ProviderCacheRegistry = providerCacheRegistry,
  pause: () => Promise<void> = () => new Promise(resolve => setTimeout(resolve, 0)),
): Promise<number> {
  const directory = resolve(root);
  // Nothing to tidy: no cache is made for it.
  if (!existsSync(join(directory, "cache.sqlite"))) return 0;
  let moved = 0;
  const mayWrite = () => registry.canWrite(directory, registry.writeEpoch(directory));
  try {
    for (;;) {
      if (!mayWrite()) return moved;
      const db = registry.database(directory);
      // Read under the write lock: a row another codepulse changes meanwhile is moved as it is now.
      const count = db
        .transaction(() => {
          const sizes = db
            .query<{ id: number; bytes: number }, [number]>(
              "SELECT id, length(CAST(payload AS BLOB)) AS bytes FROM snapshots ORDER BY id LIMIT ?",
            )
            .all(TIDY_SLICE_ROWS);
          let bytes = 0;
          const slice = sizes.filter((row, index) => {
            bytes += row.bytes;
            return index === 0 || bytes <= TIDY_SLICE_BYTES;
          });
          const select = db.query<LegacyRow, [number]>("SELECT * FROM snapshots WHERE id = ?");
          for (const { id } of slice) {
            const row = select.get(id);
            if (row) adoptLegacy(db, row);
          }
          return slice.length;
        })
        .immediate();
      if (count === 0) break;
      moved += count;
      await pause();
    }
    const pragma = (name: string) =>
      registry.database(directory).query<Record<string, number>, []>(`PRAGMA ${name}`).get()?.[name] ?? 0;
    const free = pragma("freelist_count");
    if (!mayWrite() || free * pragma("page_size") < TIDY_FREE_BYTES || free * 4 < pragma("page_count")) return moved;
    if (pragma("auto_vacuum") !== 2) {
      registry.database(directory).exec("PRAGMA auto_vacuum = INCREMENTAL; VACUUM;");
      return moved;
    }
    while (pragma("freelist_count") > 0 && mayWrite()) {
      registry.database(directory).exec(`PRAGMA incremental_vacuum(${TIDY_VACUUM_PAGES});`);
      await pause();
    }
  } catch (error) {
    // Another codepulse writing: tried again next start, without pausing this one's own writes.
    if (!isCacheBusy(error)) registry.reportError(directory, error);
  }
  return moved;
}
