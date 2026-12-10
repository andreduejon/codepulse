/**
 * The layers, by folder: every relative import of a module (tests aside) resolves into a layer it may use.
 * - src/core: core only, and no runtime module (node:*, bun:*). The app's logic and its ports.
 * - src/adapters: core and adapters. They implement core's ports (Git, HTTP, caches, settings, the system).
 * - src/tui: core and tui, and no runtime module. The terminal front end; it reaches the adapters only through the
 *   ports.
 * - the root (src/*.ts, src/cli): anything. It builds the adapters and hands them to the front end.
 * The linter refuses the same imports by folder name as they are written; this catches every other way across.
 * And no module imports itself again through others, a type aside: in a cycle one module runs before what it imports
 * is defined, and a value read as it loads is undefined. Inside the front end its folders keep an order (below).
 */
import { expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

const src = resolve(import.meta.dir);
type Layer = "core" | "adapters" | "tui" | "root";
const MAY_USE: Record<Layer, readonly Layer[]> = {
  core: ["core"],
  adapters: ["core", "adapters"],
  tui: ["core", "tui"],
  root: ["core", "adapters", "tui", "root"],
};

const layerOf = (file: string): Layer => {
  const top = relative(src, file).split(/[\\/]/)[0];
  return top === "core" || top === "adapters" || top === "tui" ? top : "root";
};

function modules(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return modules(path);
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts")
      ? [path]
      : [];
  });
}

test("each layer imports only the layers it may use", () => {
  const crossings: string[] = [];
  for (const file of modules(src)) {
    const from = layerOf(file);
    for (const match of readFileSync(file, "utf-8").matchAll(/(?:from|import)\s*\(?\s*"(\.[^"]+)"/g)) {
      const target = resolve(dirname(file), match[1]);
      if (relative(src, target).startsWith("..")) continue; // package.json and the like
      const to = layerOf(target);
      if (!MAY_USE[from].includes(to)) crossings.push(`${relative(src, file)} (${from}) → ${match[1]} (${to})`);
    }
  }
  expect(crossings).toEqual([]);
});

test("core and the front end use no runtime module", () => {
  const runtime: string[] = [];
  for (const file of [...modules(join(src, "core")), ...modules(join(src, "tui"))]) {
    for (const match of readFileSync(file, "utf-8").matchAll(/(?:from|import)\s*\(?\s*"((?:node|bun):[^"]+)"/g)) {
      runtime.push(`${relative(src, file)} → ${match[1]}`);
    }
  }
  expect(runtime).toEqual([]);
});

/** The front end's only uses of the runtime's globals, as docs/architecture.md names them. */
const TUI_RUNTIME_GLOBALS: Record<string, string> = {
  "tui/utils/terminal-text.ts": "Bun", // text width
  "tui/utils/group-repos.ts": "process", // the platform, to compare repository paths
};

test("the front end reads Bun and process only where it says", () => {
  const uses: string[] = [];
  for (const file of modules(join(src, "tui"))) {
    const code = readFileSync(file, "utf-8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/\/\/.*$/gm, "");
    const name = relative(src, file).split(/[\\/]/).join("/");
    for (const [, global] of code.matchAll(/(?<![\w.$])(Bun|process)\s*\./g)) {
      if (TUI_RUNTIME_GLOBALS[name] !== global) uses.push(`${name} → ${global}`);
    }
  }
  expect([...new Set(uses)]).toEqual([]);
});

/** A module's file from an import of it: its own name, with `.ts` or `.tsx`, or its folder's index. */
function moduleFile(from: string, specifier: string): string | null {
  const base = resolve(dirname(from), specifier);
  const candidates = [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts"), join(base, "index.tsx")];
  return candidates.find(path => /\.tsx?$/.test(path) && existsSync(path)) ?? null;
}

/** What a module imports that runs, `import("…")` included: `import type` and imports of types only left out. */
function runtimeImports(file: string): string[] {
  const text = readFileSync(file, "utf-8");
  const imports: string[] = [];
  for (const [, names, specifier] of text.matchAll(/^(?:import|export)\s+(?!type\b)([^;]*?)\s+from\s+"(\.[^"]+)"/gms)) {
    const list = names.trim();
    const typesOnly =
      /^\{[^}]*\}$/.test(list) &&
      list
        .slice(1, -1)
        .split(",")
        .map(name => name.trim())
        .filter(Boolean)
        .every(name => name.startsWith("type "));
    const target = typesOnly ? null : moduleFile(file, specifier);
    if (target) imports.push(target);
  }
  for (const [, bare, dynamic] of text.matchAll(/^import\s+"(\.[^"]+)"|\bimport\(\s*"(\.[^"]+)"\s*\)/gm)) {
    const target = moduleFile(file, bare ?? dynamic ?? "");
    if (target) imports.push(target);
  }
  return imports;
}

test("no module imports itself again through others", () => {
  const files = modules(src);
  const graph = new Map(files.map(file => [file, runtimeImports(file)] as const));
  // Tarjan's strongly connected components: each with more than one module is a cycle.
  const order = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const cycles: string[] = [];
  const visit = (file: string) => {
    order.set(file, order.size);
    low.set(file, order.get(file) ?? 0);
    stack.push(file);
    onStack.add(file);
    for (const next of graph.get(file) ?? []) {
      if (!order.has(next)) {
        visit(next);
        low.set(file, Math.min(low.get(file) ?? 0, low.get(next) ?? 0));
      } else if (onStack.has(next)) low.set(file, Math.min(low.get(file) ?? 0, order.get(next) ?? 0));
    }
    if (low.get(file) !== order.get(file)) return;
    const component: string[] = [];
    let top: string | undefined;
    do {
      top = stack.pop();
      if (top) {
        onStack.delete(top);
        component.push(relative(src, top));
      }
    } while (top && top !== file);
    // A module that imports itself is a cycle of one.
    if (component.length > 1 || graph.get(file)?.includes(file)) cycles.push(component.sort().join(", "));
  };
  for (const file of files) if (!order.has(file)) visit(file);
  expect(graph.size).toBeGreaterThan(100);
  expect(cycles).toEqual([]);
});

/**
 * The front end's own order, lowest first: a module imports what runs only from its own level or a lower one (a type
 * from anywhere). The plain helpers come first and the app last; each provider's terminal module sits above what the
 * providers share, which sits above the screens and parts every view uses. A provider imports no other provider.
 */
const TUI_ORDER: readonly { level: string; holds: (path: readonly string[]) => boolean }[] = [
  {
    level: "helpers (types, utils, keyboard, settings, debug, the folder's own files)",
    holds: path => path.length === 1 || ["types", "utils", "keyboard", "settings", "debug"].includes(path[0]),
  },
  { level: "graph", holds: path => path[0] === "graph" },
  { level: "context", holds: path => path[0] === "context" },
  { level: "hooks", holds: path => path[0] === "hooks" },
  { level: "providers' common files (providers/*.ts)", holds: path => path[0] === "providers" && path.length === 2 },
  { level: "components and dashboard", holds: path => path[0] === "components" || path[0] === "dashboard" },
  { level: "providers/shared", holds: path => path[0] === "providers" && path[1] === "shared" },
  { level: "a provider (providers/<id>)", holds: path => path[0] === "providers" },
  { level: "app", holds: path => path[0] === "app" },
];

const tuiLevel = (file: string): number => {
  const path = relative(join(src, "tui"), file).split(/[\\/]/);
  const level = TUI_ORDER.findIndex(entry => entry.holds(path));
  if (level < 0) throw new Error(`${relative(src, file)} is in no level of the front end's order`);
  return level;
};

test("the front end imports what runs only from its own level or below", () => {
  const upward: string[] = [];
  const tui = join(src, "tui");
  for (const file of modules(tui)) {
    const from = tuiLevel(file);
    for (const target of runtimeImports(file)) {
      if (relative(tui, target).startsWith("..")) continue;
      const to = tuiLevel(target);
      const provider = (path: string) => /^providers[\\/](?!shared[\\/])([^\\/]+)[\\/]/.exec(relative(tui, path))?.[1];
      // Providers share a level, but one never runs another's code.
      if (provider(file) && provider(target) && provider(file) !== provider(target))
        upward.push(`${relative(src, file)} → ${relative(src, target)} (another provider's)`);
      else if (to > from)
        upward.push(
          `${relative(src, file)} (${TUI_ORDER[from].level}) → ${relative(src, target)} (${TUI_ORDER[to].level})`,
        );
    }
  }
  expect(upward).toEqual([]);
});

/** The providers' own folders in core and adapters: those with an id (`core/<provider>/id.ts`). */
const PROVIDER_FOLDERS = readdirSync(join(src, "core")).filter(name => existsSync(join(src, "core", name, "id.ts")));

test("a provider's core and adapters run no other provider's code", () => {
  const providerOf = (file: string) => {
    const [layer, folder] = relative(src, file).split(/[\\/]/);
    return (layer === "core" || layer === "adapters") && PROVIDER_FOLDERS.includes(folder) ? folder : undefined;
  };
  const crossings: string[] = [];
  for (const file of [...modules(join(src, "core")), ...modules(join(src, "adapters"))]) {
    const own = providerOf(file);
    if (!own) continue;
    for (const target of runtimeImports(file)) {
      const other = providerOf(target);
      if (other && other !== own) crossings.push(`${relative(src, file)} → ${relative(src, target)}`);
    }
  }
  expect(PROVIDER_FOLDERS.length).toBeGreaterThan(0);
  expect(crossings).toEqual([]);
});
