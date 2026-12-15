import { afterEach, describe, expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { closeProviderCaches } from "../src/adapters/cache/sha-sqlite-cache";
import { createRegistryLookup, RegistryCache } from "../src/adapters/snyk/registry";
import type { SnykCommandRunner } from "../src/adapters/snyk/scanner";
import { removeFolder } from "../src/testing/remove-folder";

const roots: string[] = [];
async function cacheRoot() {
  const root = await mkdtemp(join(tmpdir(), "codepulse-registry-"));
  roots.push(root);
  return root;
}
afterEach(async () => {
  for (const root of roots.splice(0)) {
    await removeFolder(root, () => closeProviderCaches(root));
  }
});

/**
 * pnpm and npm answering `outputs` to `view`; each runs (`--version`) unless named in `broken`, and names `registry`
 * as its registry when given.
 */
function runner(outputs: Record<string, string>, broken: string[] = [], registry?: string) {
  const calls: string[][] = [];
  const run: SnykCommandRunner = async command => {
    if (command[1] === "--version") {
      if (broken.includes(command[0] ?? "")) throw new Error("Unable to resolve the pnpm entrypoint for pnpm.cmd.");
      return { stdout: "10.12.1\n", exitCode: 0 };
    }
    if (command[1] === "config")
      return registry === undefined ? { stdout: "", exitCode: 1 } : { stdout: `${registry}\n`, exitCode: 0 };
    calls.push(command);
    const stdout = outputs[command.slice(2, -1).join(" ")];
    return stdout === undefined ? { stdout: "", stderr: "E404", exitCode: 1 } : { stdout, exitCode: 0 };
  };
  return { run, calls };
}

describe("registry lookup", () => {
  test("asks pnpm view, keeps only dependency ranges, and caches across lookups", async () => {
    const root = await cacheRoot();
    const { run, calls } = runner({
      "path-to-regexp versions": JSON.stringify(["0.1.10", "0.1.12"]),
      "express@4.21.2": JSON.stringify({
        name: "express",
        dependencies: { "path-to-regexp": "0.1.12", qs: "6.13.0" },
        optionalDependencies: { fsevents: "^2" },
        peerDependencies: { "@types/express": "*" },
        readme: "large",
      }),
    });
    const make = () =>
      createRegistryLookup({
        runCommand: run,
        cwd: "/repo",
        env: {},
        scope: "repo",
        which: name => (name === "pnpm" ? "/usr/local/bin/pnpm" : null),
        cache: new RegistryCache(root),
      });
    const lookup = make();
    expect(await lookup?.versions("path-to-regexp")).toEqual(["0.1.10", "0.1.12"]);
    expect(await lookup?.dependencies("express", "4.21.2")).toEqual({
      ranges: {
        fsevents: "^2",
        "path-to-regexp": "0.1.12",
        qs: "6.13.0",
      },
      peers: { "@types/express": "*" },
    });
    expect(calls).toEqual([
      ["pnpm", "view", "path-to-regexp", "versions", "--json"],
      ["pnpm", "view", "express@4.21.2", "--json"],
    ]);
    // A later scan reads the cache instead of the registry.
    const again = make();
    expect((await again?.dependencies("express", "4.21.2"))?.ranges).toMatchObject({ qs: "6.13.0" });
    expect(await again?.versions("path-to-regexp")).toEqual(["0.1.10", "0.1.12"]);
    expect(calls).toHaveLength(2);
  });

  test("a package in both dependencies and optionalDependencies takes the optional range, as npm installs it", async () => {
    const root = await cacheRoot();
    const { run } = runner({
      "parent@1.0.0": JSON.stringify({
        dependencies: { child: "^2.0.0" },
        optionalDependencies: { child: "^1.0.0" },
      }),
    });
    const lookup = createRegistryLookup({
      runCommand: run,
      cwd: "/repo",
      env: {},
      scope: "repo",
      which: () => "/usr/bin/npm",
      cache: new RegistryCache(root),
    });
    // With `^2.0.0` an override pinning 2.x looked removable, and removing it let 1.x back in.
    expect((await lookup?.dependencies("parent", "1.0.0"))?.ranges).toEqual({ child: "^1.0.0" });
  });

  test("answers null when the registry fails, without caching the failure", async () => {
    const root = await cacheRoot();
    const { run, calls } = runner({});
    const lookup = createRegistryLookup({
      runCommand: run,
      cwd: "/repo",
      env: {},
      scope: "repo",
      which: () => "/usr/bin/npm",
      cache: new RegistryCache(root),
    });
    expect(await lookup?.versions("missing")).toBeNull();
    expect(await lookup?.dependencies("missing", "1.0.0")).toBeNull();
    expect(calls[0][0]).toBe("pnpm");
    expect(new RegistryCache(root).read("repo:versions:missing")).toBeUndefined();
  });

  test("a registry that doesn't answer in time is given up for the rest of the check, not waited for at each package", async () => {
    const root = await cacheRoot();
    let views = 0;
    // pnpm runs, its registry never answers: each view waits until its time limit stops it.
    const run: SnykCommandRunner = async (command, options) => {
      if (command[1] === "--version") return { stdout: "10.12.1\n", exitCode: 0 };
      if (command[1] === "config") return { stdout: "", exitCode: 1 };
      views++;
      return await new Promise((_, reject) =>
        options?.signal?.addEventListener("abort", () => reject(new Error("timed out")), { once: true }),
      );
    };
    const lookup = createRegistryLookup({
      runCommand: run,
      cwd: "/repo",
      env: {},
      scope: "repo",
      which: () => "/usr/bin/pnpm",
      cache: new RegistryCache(root),
      timeoutMs: 50,
    });
    const names = Array.from({ length: 8 }, (_, index) => `package-${index}`);
    expect(await Promise.all(names.map(name => lookup?.versions(name)))).toEqual(names.map(() => null));
    // The first four ran at once and timed out: the four waiting behind them didn't ask.
    expect(views).toBe(4);
  });

  test("keeps each repository's answers apart, since their registries can differ", async () => {
    const root = await cacheRoot();
    const make = (scope: string, versions: string[]) =>
      createRegistryLookup({
        runCommand: runner({ "shared versions": JSON.stringify(versions) }).run,
        cwd: `/${scope}`,
        env: {},
        scope,
        which: () => "/usr/bin/npm",
        cache: new RegistryCache(root),
      });
    expect(await make("first", ["1.0.0"])?.versions("shared")).toEqual(["1.0.0"]);
    expect(await make("second", ["2.0.0"])?.versions("shared")).toEqual(["2.0.0"]);
    expect(await make("first", ["3.0.0"])?.versions("shared")).toEqual(["1.0.0"]);
  });

  test("keeps the answers of each registry apart, also for one repository", async () => {
    const root = await cacheRoot();
    const make = (registry: string, versions: string[]) =>
      createRegistryLookup({
        runCommand: runner({ "shared versions": JSON.stringify(versions) }, [], registry).run,
        cwd: "/repo",
        env: {},
        scope: "repo",
        which: () => "/usr/bin/npm",
        cache: new RegistryCache(root),
      });
    expect(await make("https://registry.npmjs.org/", ["1.0.0"])?.versions("shared")).toEqual(["1.0.0"]);
    expect(await make("https://npm.example.com/", ["2.0.0"])?.versions("shared")).toEqual(["2.0.0"]);
    expect(await make("https://registry.npmjs.org/", ["3.0.0"])?.versions("shared")).toEqual(["1.0.0"]);
  });

  test("a scoped package's answers are kept per its own registry (@scope:registry), not the default one's", async () => {
    const root = await cacheRoot();
    const make = (scoped: string | undefined, versions: string[]) => {
      const configs: string[] = [];
      const run: SnykCommandRunner = async command => {
        if (command[1] === "--version") return { stdout: "10.12.1\n", exitCode: 0 };
        if (command[1] === "config") {
          configs.push(command[3] ?? "");
          // npm says `undefined` for a scope without a registry of its own.
          if (command[3] === "@acme:registry") return { stdout: `${scoped ?? "undefined"}\n`, exitCode: 0 };
          return { stdout: "https://registry.npmjs.org/\n", exitCode: 0 };
        }
        return { stdout: JSON.stringify(versions), exitCode: 0 };
      };
      const lookup = createRegistryLookup({
        runCommand: run,
        cwd: "/repo",
        env: {},
        scope: "repo",
        which: () => "/usr/bin/npm",
        cache: new RegistryCache(root),
      });
      return { lookup, configs };
    };
    const first = make("https://npm.acme.example/", ["1.0.0"]);
    expect(await first.lookup?.versions("@acme/kit")).toEqual(["1.0.0"]);
    // Another checkout whose .npmrc sends @acme elsewhere, under the same default registry.
    expect(await make("https://npm.other.example/", ["2.0.0"]).lookup?.versions("@acme/kit")).toEqual(["2.0.0"]);
    // A scope without its own registry is the default registry's, and asked once.
    const plain = make(undefined, ["3.0.0"]);
    expect(await plain.lookup?.versions("@acme/kit")).toEqual(["3.0.0"]);
    expect(await plain.lookup?.versions("@acme/tools")).toEqual(["3.0.0"]);
    expect(plain.configs.filter(key => key === "@acme:registry")).toHaveLength(1);
  });

  test("a pnpm on PATH that doesn't run leaves the lookups to npm", async () => {
    const { run, calls } = runner({ "left-pad versions": JSON.stringify(["1.3.0"]) }, ["pnpm"]);
    const lookup = createRegistryLookup({
      runCommand: run,
      cwd: "/repo",
      env: {},
      scope: "repo",
      which: () => "/usr/bin/tool",
      cache: new RegistryCache(await cacheRoot()),
    });
    expect(await lookup?.versions("left-pad")).toEqual(["1.3.0"]);
    expect(calls.map(command => command[0])).toEqual(["npm"]);
  });

  test("falls back to npm, and takes a Windows shim (the runner starts it through its Node)", async () => {
    const { run } = runner({});
    const which = (paths: Record<string, string>) => (name: string) => paths[name] ?? null;
    const options = {
      runCommand: run,
      cwd: "/repo",
      env: {},
      scope: "repo",
      cache: new RegistryCache(await cacheRoot()),
    };
    expect(createRegistryLookup({ ...options, which: which({ npm: "/usr/bin/npm" }) })).not.toBeNull();
    expect(createRegistryLookup({ ...options, which: which({ npm: "C:\\nodejs\\npm.cmd" }) })).not.toBeNull();
    expect(createRegistryLookup({ ...options, which: which({}) })).toBeNull();
  });
});
