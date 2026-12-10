/**
 * OpenTUI's Solid plugin with its output kept on disk, for tests and source runs (bunfig.toml preloads it for both).
 * Each `--parallel` worker is a process of its own and would transform the whole app again (about 4× the CPU of the
 * suite run in one process); with this, a file is transformed once per change of its contents or of what transforms it.
 *
 * OpenTUI's plugin is loaded only when a file must be transformed: it loads Babel (about 50 ms a process), which a run
 * of plain TypeScript (a script, the installer checks) or one the cache serves whole never needs. Until then its
 * handlers stand here under its own filters, and the first time it loads, `matchesOpenTui` checks they are still the
 * ones it registers: an update of OpenTUI that changes them stops the run instead of transforming without it.
 *
 * The key is the file's path and contents and the installed versions of everything that makes the code, read anew by
 * each process, so an entry never goes stale: a changed input is another entry. Babel runs with no config file of the
 * repository's, so nothing else feeds it.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type OnLoadResult, plugin } from "bun";

type Args = { path: string };
type Result = OnLoadResult | undefined;
type Handler = (args: Args) => Promise<Result> | Result;

const installedKey = Symbol.for("codepulse.solid.cache");
const opentuiKey = Symbol.for("opentui.solid.transform");
const state = globalThis as Record<symbol, { installed?: boolean } | undefined>;

const root = join(import.meta.dir, "..");
const dir = process.env.CODEPULSE_SOLID_CACHE ?? join(root, "node_modules", ".cache", "solid-transform");
const DAY_MS = 24 * 60 * 60_000;
/**
 * Entries written this long ago go, used or not (one still used is transformed again): each edit leaves its old one.
 */
const MONTH_MS = 30 * DAY_MS;

/** OpenTUI's filters (scripts/solid-plugin.js): solid-js's server builds read as the client ones, and every JSX file. */
const SERVER_FILTER = /[/\\]node_modules[/\\]solid-js[/\\]dist[/\\]server\.js(?:[?#].*)?$/;
const STORE_SERVER_FILTER = /[/\\]node_modules[/\\]solid-js[/\\]store[/\\]dist[/\\]server\.js(?:[?#].*)?$/;
const SOURCE_FILTER = /\.[cm]?[jt]sx(?:[?#].*)?$/;

const stripQuery = (path: string) => path.replace(/[?#].*$/, "");

/** The installed versions of what makes the code, and the lockfile's hash (every package's version). */
function computeSalt(): string {
  const version = (name: string) => {
    try {
      return (JSON.parse(readFileSync(join(root, "node_modules", name, "package.json"), "utf8")) as { version: string })
        .version;
    } catch {
      return "none";
    }
  };
  /** The lockfile: every installed package's version, those that shape the transform included. */
  const lockfile = (() => {
    try {
      return createHash("sha1")
        .update(readFileSync(join(root, "bun.lock")))
        .digest("hex");
    } catch {
      return "none";
    }
  })();
  return [
    `bun@${Bun.version}`,
    `bun.lock@${lockfile}`,
    ...[
      "@opentui/solid",
      "@babel/core",
      "@babel/preset-typescript",
      "babel-preset-solid",
      "babel-plugin-jsx-dom-expressions",
    ].map(name => `${name}@${version(name)}`),
  ].join(" ");
}

let cache: { salt: string } | null | undefined;

/** The cache, made ready by the first file it is asked for: null when it can't be kept (a read-only checkout). */
function openCache(): { salt: string } | null {
  if (cache !== undefined) return cache;
  cache = null;
  // A script run where nothing is installed makes no node_modules folder of its own.
  if (!process.env.CODEPULSE_SOLID_CACHE && !existsSync(join(root, "node_modules"))) return cache;
  try {
    mkdirSync(dir, { recursive: true });
  } catch {
    return cache;
  }
  cache = { salt: computeSalt() };
  // Old entries go, looked for at most once a day: a stat of every entry costs each of the suite's processes.
  const stamp = join(dir, ".gc-stamp");
  let due = true;
  try {
    due = Date.now() - statSync(stamp).mtimeMs > DAY_MS;
  } catch {}
  if (due) {
    try {
      writeFileSync(stamp, "");
      const cutoff = Date.now() - MONTH_MS;
      for (const name of readdirSync(dir)) {
        if (name.startsWith(".")) continue;
        const path = join(dir, name);
        if (statSync(path).mtimeMs < cutoff) rmSync(path, { force: true });
      }
    } catch {
      // Another worker removed one first: nothing to do.
    }
  }
  return cache;
}

/**
 * Whether OpenTUI's plugin registers what stands here for it: the three filters above, and nothing else. Its setup is
 * given a `build` that records every call, whatever it is.
 */
export function matchesOpenTui(setup: (build: never) => void): { handler: Handler } | { differs: string } {
  const calls: string[] = [];
  let handler: Handler | null = null;
  const build = new Proxy(
    {},
    {
      get: (_target, name) => (options: { filter?: RegExp }, registered: Handler) => {
        calls.push(`${String(name)} ${options?.filter?.source ?? ""}`);
        if (name === "onLoad" && options?.filter?.source === SOURCE_FILTER.source) handler = registered;
      },
    },
  );
  setup(build as never);
  const expected = [SERVER_FILTER, STORE_SERVER_FILTER, SOURCE_FILTER].map(filter => `onLoad ${filter.source}`);
  if (handler && calls.length === expected.length && expected.every(call => calls.includes(call))) return { handler };
  return { differs: calls.join(", ") || "nothing" };
}

let transform: Promise<Handler> | null = null;

/** OpenTUI's transform of a JSX file, loaded the first time one must be transformed. */
function openTuiTransform(): Promise<Handler> {
  transform ??= import("@opentui/solid/bun-plugin").then(({ createSolidTransformPlugin }) => {
    const found = matchesOpenTui(createSolidTransformPlugin().setup as (build: never) => void);
    if ("differs" in found)
      throw new Error(
        `OpenTUI's Solid plugin registers other handlers than scripts/solid-cache.ts stands in for (${found.differs}): update it to match.`,
      );
    return found.handler;
  });
  return transform;
}

/** solid-js's server build read as its client one, as OpenTUI's plugin does: the app renders, it doesn't serve. */
const clientBuild =
  (client: string): Handler =>
  async args => ({
    contents: await readFile(stripQuery(args.path).replace("server.js", client), "utf8"),
    loader: "js",
  });

/** A JSX file's code: from the cache, else OpenTUI's transform, kept for next time. */
const transformed: Handler = async args => {
  const kept = openCache();
  if (!kept) return (await openTuiTransform())(args);
  const path = stripQuery(args.path);
  const keyOf = (contents: Buffer) =>
    createHash("sha1").update(kept.salt).update("\0").update(path).update("\0").update(contents).digest("hex");
  const key = keyOf(readFileSync(path));
  const file = join(dir, `${key}.js`);
  try {
    return { contents: readFileSync(file, "utf8"), loader: "js" } satisfies OnLoadResult;
  } catch {}
  const result = await (await openTuiTransform())(args);
  // The transform reads the file itself: one changed in between (an editor saving) is not kept under the key of what
  // it was before.
  let unchanged = false;
  try {
    unchanged = keyOf(readFileSync(path)) === key;
  } catch {}
  if (unchanged && result && "contents" in result && typeof result.contents === "string") {
    // Written whole, then renamed: a worker reading at the same moment sees the old state or the new, never half.
    const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
    try {
      writeFileSync(tmp, result.contents);
      renameSync(tmp, file);
    } catch {
      // Another worker won the rename (Windows refuses to replace an open file): its entry is the same.
      try {
        rmSync(tmp, { force: true });
      } catch {
        // A scanner holding it: it stays behind, under a name no key reads.
      }
    }
  }
  return result;
};

// Once per process: the test preload and the source-run preload are the same file.
if (!state[installedKey]?.installed) {
  state[installedKey] = { installed: true };
  // OpenTUI's own preload installs its plugin unless this says one is there.
  state[opentuiKey] = { ...state[opentuiKey], installed: true };
  plugin({
    name: "codepulse-solid-cache",
    setup(build) {
      build.onLoad({ filter: SERVER_FILTER }, clientBuild("solid.js"));
      build.onLoad({ filter: STORE_SERVER_FILTER }, clientBuild("store.js"));
      build.onLoad({ filter: SOURCE_FILTER }, transformed);
    },
  });
}
