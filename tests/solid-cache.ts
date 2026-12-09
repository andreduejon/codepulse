/**
 * OpenTUI's Solid plugin with its output kept on disk, for tests and source runs. Each `--parallel` worker is a process
 * of its own and would transform the whole app again (about 4× the CPU of the suite run in one process); with this, a
 * file is transformed once per change of its contents or of what transforms it.
 *
 * Babel and the transform presets are loaded lazily on cache miss only: pure `.ts` runs and warm cache hits never load
 * `@babel/core`, hash `bun.lock`, or scan the cache directory.
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { type OnLoadResult, plugin } from "bun";

const installedKey = Symbol.for("codepulse.solid.cache");
const opentuiKey = Symbol.for("opentui.solid.transform");
const state = globalThis as Record<symbol, { installed?: boolean } | undefined>;

if (!state[installedKey]?.installed) {
  state[installedKey] = { installed: true };
  // OpenTUI's own preload installs its plugin unless this says one is there.
  state[opentuiKey] = { ...state[opentuiKey], installed: true };

  const root = join(import.meta.dir, "..");
  const dir = process.env.CODEPULSE_SOLID_CACHE ?? join(root, "node_modules", ".cache", "solid-transform");
  const DAY_MS = 24 * 60 * 60_000;
  const MONTH_MS = 30 * DAY_MS;

  let initialized = false;
  let cacheable = false;
  let salt = "";

  function computeSalt(): string {
    const version = (name: string) => {
      try {
        return (
          JSON.parse(readFileSync(join(root, "node_modules", name, "package.json"), "utf8")) as { version: string }
        ).version;
      } catch {
        return "none";
      }
    };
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

  function initCache(): void {
    if (initialized) return;
    initialized = true;
    // Never create a stray node_modules/ directory when running standalone scripts without dependencies installed.
    if (!process.env.CODEPULSE_SOLID_CACHE && !existsSync(join(root, "node_modules"))) return;
    try {
      mkdirSync(dir, { recursive: true });
      cacheable = true;
    } catch {
      return;
    }

    // Reuse the computed salt across workers while bun.lock (size + mtime) and Bun.version are unchanged.
    const saltFile = join(dir, ".salt.json");
    let lockSig = "none";
    try {
      const st = statSync(join(root, "bun.lock"));
      lockSig = `${st.size}:${st.mtimeMs}`;
    } catch {}
    try {
      const cached = JSON.parse(readFileSync(saltFile, "utf8")) as {
        bun?: string;
        lock?: string;
        salt?: string;
      };
      if (cached.bun === Bun.version && cached.lock === lockSig && typeof cached.salt === "string") {
        salt = cached.salt;
      }
    } catch {}
    if (!salt) {
      salt = computeSalt();
      try {
        writeFileSync(saltFile, JSON.stringify({ bun: Bun.version, lock: lockSig, salt }));
      } catch {}
    }

    // Entries unused for a month go, checked at most once per day across all workers.
    const gcStamp = join(dir, ".gc-stamp");
    let shouldGc = true;
    try {
      shouldGc = Date.now() - statSync(gcStamp).mtimeMs > DAY_MS;
    } catch {}
    if (shouldGc) {
      try {
        writeFileSync(gcStamp, "");
        const cutoff = Date.now() - MONTH_MS;
        for (const name of readdirSync(dir)) {
          if (name.startsWith(".")) continue;
          const path = join(dir, name);
          if (statSync(path).mtimeMs < cutoff) rmSync(path, { force: true });
        }
      } catch {}
    }
  }

  type Args = { path: string };
  type Handler = (args: Args) => Promise<OnLoadResult | undefined> | OnLoadResult | undefined;
  let solidTransformHandler: Promise<Handler> | null = null;

  function loadSolidHandler(): Promise<Handler> {
    solidTransformHandler ??= import("@opentui/solid/bun-plugin").then(({ createSolidTransformPlugin }) => {
      let found: Handler | null = null;
      createSolidTransformPlugin().setup({
        onLoad(options: { filter: RegExp }, handler: Handler) {
          if (options.filter.test("a.tsx")) found = handler;
        },
      } as never);
      if (!found) throw new Error("OpenTUI Solid transform plugin did not register a JSX handler");
      return found;
    });
    return solidTransformHandler;
  }

  const stripQuery = (path: string) => path.replace(/[?#].*$/, "");

  plugin({
    name: "codepulse-solid-cache",
    setup(build) {
      build.onLoad({ filter: /[/\\]node_modules[/\\]solid-js[/\\]dist[/\\]server\.js(?:[?#].*)?$/ }, async args => ({
        contents: await readFile(stripQuery(args.path).replace("server.js", "solid.js"), "utf8"),
        loader: "js",
      }));
      build.onLoad(
        { filter: /[/\\]node_modules[/\\]solid-js[/\\]store[/\\]dist[/\\]server\.js(?:[?#].*)?$/ },
        async args => ({
          contents: await readFile(stripQuery(args.path).replace("server.js", "store.js"), "utf8"),
          loader: "js",
        }),
      );
      build.onLoad({ filter: /\.[cm]?[jt]sx(?:[?#].*)?$/ }, async args => {
        const path = stripQuery(args.path);
        initCache();
        if (!cacheable) return (await loadSolidHandler())(args);
        const keyOf = (contents: Buffer) =>
          createHash("sha1").update(salt).update("\0").update(path).update("\0").update(contents).digest("hex");
        const key = keyOf(readFileSync(path));
        const file = join(dir, `${key}.js`);
        try {
          return { contents: readFileSync(file, "utf8"), loader: "js" } satisfies OnLoadResult;
        } catch {}
        const result = await (await loadSolidHandler())(args);
        let unchanged = false;
        try {
          unchanged = keyOf(readFileSync(path)) === key;
        } catch {}
        if (unchanged && result && "contents" in result && typeof result.contents === "string") {
          const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
          try {
            writeFileSync(tmp, result.contents);
            renameSync(tmp, file);
          } catch {
            try {
              rmSync(tmp, { force: true });
            } catch {}
          }
        }
        return result;
      });
    },
  });
}
