import type { Database } from "bun:sqlite";
import { addDebugEvent } from "../../core/debug-events";
import type { RegistryLookup } from "../../core/snyk/registry-lookup";
import {
  DEFAULT_PROVIDER_CACHE_ROOT,
  type ProviderCacheRegistry,
  providerCacheRegistry,
} from "../cache/sha-sqlite-cache";
import type { SnykCommandRunner } from "./scanner";

/** Version lists change; a published version's dependencies never do. */
const VERSIONS_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_CACHED_ENTRIES = 20_000;
const COMMAND_TIMEOUT_MS = 20_000;
const MAX_PARALLEL_COMMANDS = 4;

/** Registry answers shared by all repositories, in the provider cache database next to scan snapshots. */
export class RegistryCache {
  private db: Database | null;

  constructor(root = DEFAULT_PROVIDER_CACHE_ROOT, registry: ProviderCacheRegistry = providerCacheRegistry) {
    try {
      this.db = registry.database(root);
      // Its own table, so older Codepulse versions keep reading the same database.
      this.db.exec(
        "CREATE TABLE IF NOT EXISTS registry_metadata (key TEXT PRIMARY KEY, payload TEXT NOT NULL CHECK (json_valid(payload)), fetched_at INTEGER NOT NULL);",
      );
    } catch {
      this.db = null;
    }
  }

  read(key: string, maxAgeMs = Number.POSITIVE_INFINITY): unknown {
    try {
      const row = this.db
        ?.query<{ payload: string; fetched_at: number }, [string]>(
          "SELECT payload, fetched_at FROM registry_metadata WHERE key = ?",
        )
        .get(key);
      return row && Date.now() - row.fetched_at <= maxAgeMs ? JSON.parse(row.payload) : undefined;
    } catch {
      return undefined;
    }
  }

  write(key: string, value: unknown): void {
    try {
      this.db
        ?.query("INSERT OR REPLACE INTO registry_metadata (key, payload, fetched_at) VALUES (?, ?, ?)")
        .run(key, JSON.stringify(value), Date.now());
      this.db
        ?.query(
          "DELETE FROM registry_metadata WHERE key IN (SELECT key FROM registry_metadata ORDER BY fetched_at DESC LIMIT -1 OFFSET ?)",
        )
        .run(MAX_CACHED_ENTRIES);
    } catch {}
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

const ranges = (value: unknown): Record<string, string> =>
  isRecord(value)
    ? Object.fromEntries(
        Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
      )
    : {};

/**
 * Registry lookups through `pnpm view` (or `npm view`), so the project's and the user's `.npmrc` registries and
 * credentials apply. Null when neither is on PATH. A Windows `.cmd` shim is started through its Node (`runCommand`).
 * Answers it can't get (a broken tool, a registry that doesn't answer) are unknown, never an error.
 */
export function createRegistryLookup(options: {
  runCommand: SnykCommandRunner;
  cwd: string;
  /**
   * The environment pnpm and npm run in: the scan's, without a provider's token. They run in the repository's own
   * folder and read its `.npmrc`, which can put an environment variable into a request.
   */
  env: Record<string, string | undefined>;
  /** Repositories can point at different registries, so cached answers stay per repository (its cache hash). */
  scope: string;
  signal?: AbortSignal;
  which: (command: string) => string | null;
  cache: RegistryCache;
  /** How long one command may take, in milliseconds (20 s). */
  timeoutMs?: number;
}): RegistryLookup | null {
  const timeoutMs = options.timeoutMs ?? COMMAND_TIMEOUT_MS;
  const candidates = ["pnpm", "npm"].filter(name => options.which(name));
  if (candidates.length === 0) {
    addDebugEvent({
      source: "Snyk",
      message: "Override check skipped: pnpm or npm not found on PATH.",
      status: "info",
    });
    return null;
  }
  let chosen: Promise<string | null> | undefined;
  /**
   * The first of pnpm and npm that runs (its `--version` ends well), as Menu → Providers counts them: a pnpm that is on
   * PATH but broken leaves the lookups to npm. Asked once.
   */
  const tool = () =>
    (chosen ??= (async () => {
      for (const name of candidates) {
        try {
          const signals = [AbortSignal.timeout(timeoutMs), ...(options.signal ? [options.signal] : [])];
          const result = await options.runCommand([name, "--version"], {
            cwd: options.cwd,
            env: options.env,
            signal: AbortSignal.any(signals),
          });
          if (result.exitCode === 0) return name;
        } catch {
          if (options.signal?.aborted) throw options.signal.reason;
        }
      }
      addDebugEvent({ source: "Snyk", message: "Override check skipped: neither pnpm nor npm runs.", status: "info" });
      return null;
    })());
  let running = 0;
  const waiting: (() => void)[] = [];
  /**
   * A registry that didn't answer in time (unreachable, a VPN down): the rest of this check asks it nothing, so a
   * repository with many packages doesn't wait 20 s for each. The next check asks again.
   */
  let unanswered = false;
  const view = async (args: string[]): Promise<unknown> => {
    if (running >= MAX_PARALLEL_COMMANDS) await new Promise<void>(resolve => waiting.push(resolve));
    running++;
    const timeout = AbortSignal.timeout(timeoutMs);
    try {
      if (unanswered) return undefined;
      const name = await tool();
      if (!name) return undefined;
      const signals = [timeout, ...(options.signal ? [options.signal] : [])];
      const result = await options.runCommand([name, "view", ...args, "--json"], {
        cwd: options.cwd,
        env: options.env,
        signal: AbortSignal.any(signals),
      });
      return result.exitCode === 0 && result.stdout.trim() ? JSON.parse(result.stdout) : undefined;
    } catch {
      if (options.signal?.aborted) throw options.signal.reason;
      if (timeout.aborted && !unanswered) {
        unanswered = true;
        addDebugEvent({
          source: "Snyk",
          message: "Override check stopped asking the registry: it didn't answer in time.",
          status: "info",
        });
      }
      return undefined;
    } finally {
      running--;
      waiting.shift()?.();
    }
  };
  const configAsked = new Map<string, Promise<string>>();
  /** One of the tool's settings, as the project's and the user's `.npmrc` set it. Asked once; empty when unset. */
  const configValue = (key: string) => {
    let asked = configAsked.get(key);
    if (!asked) {
      asked = (async () => {
        const name = await tool();
        if (!name) return "";
        try {
          const signals = [AbortSignal.timeout(timeoutMs), ...(options.signal ? [options.signal] : [])];
          const result = await options.runCommand([name, "config", "get", key], {
            cwd: options.cwd,
            env: options.env,
            signal: AbortSignal.any(signals),
          });
          const value = result.exitCode === 0 ? result.stdout.trim() : "";
          // npm and pnpm say `undefined` for a setting nobody set.
          return value === "undefined" ? "" : value;
        } catch {
          if (options.signal?.aborted) throw options.signal.reason;
          return "";
        }
      })();
      configAsked.set(key, asked);
    }
    return asked;
  };
  /**
   * The registry the tool asks for a package: its scope's own (`@acme:registry`), else the default one. Two checkouts
   * of a repository, or two users of one machine, can point at different ones, so the answers are kept per registry
   * too. Empty when the tool doesn't say.
   */
  const registryFor = async (name: string) => {
    const slash = name.indexOf("/");
    const scoped = name.startsWith("@") && slash > 0 ? await configValue(`${name.slice(0, slash)}:registry`) : "";
    return scoped || configValue("registry");
  };
  const remembered = new Map<string, Promise<unknown>>();
  const lookup = async (name: string, entry: string, maxAgeMs: number, load: () => Promise<unknown>) => {
    const registry = await registryFor(name);
    const key = registry ? `${options.scope}@${registry}:${entry}` : `${options.scope}:${entry}`;
    let pending = remembered.get(key);
    if (!pending) {
      pending = (async () => {
        const cached = options.cache.read(key, maxAgeMs);
        if (cached !== undefined) return cached;
        const loaded = await load();
        if (loaded !== undefined) options.cache.write(key, loaded);
        return loaded;
      })();
      remembered.set(key, pending);
    }
    return pending;
  };
  return {
    async versions(name) {
      const value = await lookup(name, `versions:${name}`, VERSIONS_TTL_MS, () => view([name, "versions"]));
      if (typeof value === "string") return [value];
      return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : null;
    },
    async dependencies(name, version) {
      // `manifest2`: the ranges kept under `manifest` let `dependencies` win over `optionalDependencies`.
      const value = await lookup(name, `manifest2:${name}@${version}`, Number.POSITIVE_INFINITY, async () => {
        const manifest = await view([`${name}@${version}`]);
        // `view` of an exact version is one manifest; keep only what the check reads. A package in both
        // `dependencies` and `optionalDependencies` is installed by the optional one's range, as npm does.
        return isRecord(manifest)
          ? {
              ranges: { ...ranges(manifest.dependencies), ...ranges(manifest.optionalDependencies) },
              peers: ranges(manifest.peerDependencies),
            }
          : undefined;
      });
      return isRecord(value) ? { ranges: ranges(value.ranges), peers: ranges(value.peers) } : null;
    },
  };
}
