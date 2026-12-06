/**
 * OpenTUI's Solid plugin with its output kept on disk, for tests and source runs. Each `--parallel` worker is a process
 * of its own and would transform the whole app again (about 4× the CPU of the suite run in one process); with this, a
 * file is transformed once per change of its contents or of what transforms it.
 *
 * OpenTUI's handlers run unchanged (its filters, its redirects, its transform): only a handler that returns a source
 * file's code gets the cache in front. The key is the file's path and contents and the installed versions of everything
 * that makes the code, so an entry never goes stale: a changed input is another entry. Babel runs with no config file
 * of the repository's, so nothing else feeds it.
 */

import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createSolidTransformPlugin } from "@opentui/solid/bun-plugin";
import { type OnLoadResult, plugin } from "bun";

const root = join(import.meta.dir, "..");
const dir = process.env.CODEPULSE_SOLID_CACHE ?? join(root, "node_modules", ".cache", "solid-transform");
mkdirSync(dir, { recursive: true });

const version = (name: string) => {
  try {
    return (JSON.parse(readFileSync(join(root, "node_modules", name, "package.json"), "utf8")) as { version: string })
      .version;
  } catch {
    return "none";
  }
};
const salt = [
  `bun@${Bun.version}`,
  ...[
    "@opentui/solid",
    "@babel/core",
    "@babel/preset-typescript",
    "babel-preset-solid",
    "babel-plugin-jsx-dom-expressions",
  ].map(name => `${name}@${version(name)}`),
].join(" ");

// OpenTUI's own preload installs its plugin unless this says one is there.
const state = globalThis as Record<symbol, { installed?: boolean } | undefined>;
const key = Symbol.for("opentui.solid.transform");
state[key] = { ...state[key], installed: true };

type Args = { path: string };
type Result = OnLoadResult | undefined;
const inner = createSolidTransformPlugin();
plugin({
  name: "codepulse-solid-cache",
  setup(build) {
    const onLoad = (options: { filter: RegExp }, handler: (args: Args) => Promise<Result> | Result) =>
      build.onLoad(options, async (args: Args) => {
        const path = args.path.replace(/[?#].*$/, "");
        // Only the transform of a source file is worth keeping: the redirects only read a file.
        if (!/\.[cm]?[jt]sx$/.test(path)) return handler(args);
        const hash = createHash("sha1").update(salt).update("\0").update(path).update("\0");
        const file = join(dir, `${hash.update(readFileSync(path)).digest("hex")}.js`);
        try {
          return { contents: readFileSync(file, "utf8"), loader: "js" } satisfies OnLoadResult;
        } catch {}
        const result = await handler(args);
        if (result && "contents" in result && typeof result.contents === "string") {
          // Written whole, then renamed: a worker reading at the same moment sees the old state or the new, never half.
          const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
          try {
            writeFileSync(tmp, result.contents);
            renameSync(tmp, file);
          } catch {
            // Another worker won the rename (Windows refuses to replace an open file): its entry is the same.
            rmSync(tmp, { force: true });
          }
        }
        return result;
      });
    inner.setup({ ...build, onLoad } as unknown as Parameters<typeof inner.setup>[0]);
  },
});
