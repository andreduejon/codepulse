import { describe, expect, test } from "bun:test";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { projectOverrideRules } from "../src/adapters/snyk/overrides";
import { bunSemver } from "../src/adapters/snyk/semver";
import {
  applyOverrideRules,
  highestSatisfying,
  markRemovableOverrides,
  type OverrideRule,
  overrideTarget,
  parseNpmOverrides,
  parsePnpmLockfileOverrides,
  parseYarnResolutions,
  rangesOf,
} from "../src/core/snyk/overrides";
import type { PackageRanges, RegistryLookup } from "../src/core/snyk/registry-lookup";
import type { SnykDependencyGraph } from "../src/core/snyk/types";
import { removeFolder } from "../src/testing/remove-folder";

describe("overrideTarget", () => {
  test("is the last step of a selector, without its version", () => {
    expect(overrideTarget("lodash")).toBe("lodash");
    expect(overrideTarget("lodash@<4.17.21")).toBe("lodash");
    expect(overrideTarget("@scope/pkg")).toBe("@scope/pkg");
    expect(overrideTarget("@scope/pkg@^1")).toBe("@scope/pkg");
    expect(overrideTarget("express@4>path-to-regexp")).toBe("path-to-regexp");
    expect(overrideTarget("a>@scope/b@<2")).toBe("@scope/b");
    expect(overrideTarget("lodash@>=4.17.0")).toBe("lodash");
    expect(overrideTarget("express@>=4>path-to-regexp")).toBe("path-to-regexp");
  });
});

describe("parsePnpmLockfileOverrides", () => {
  test("reads the top-level overrides section only", () => {
    const lockfile = [
      "lockfileVersion: '9.0'",
      "",
      "settings:",
      "  autoInstallPeers: true",
      "",
      "overrides:",
      "  lodash: 4.17.21",
      "  '@babel/core@<7.26': ^7.26.0",
      "  express@4>path-to-regexp: 0.1.12",
      "  'semver@>=7.0.0 <7.5.2': ^7.5.2",
      "  'webpack@>=5>terser': 5.31.0",
      "  removed-pkg: '-'",
      "",
      "importers:",
      "  .:",
      "    dependencies:",
      "      lodash:",
      "        specifier: ^4.17.0",
    ].join("\n");
    expect(parsePnpmLockfileOverrides(lockfile)).toEqual([
      { name: "lodash", spec: "4.17.21" },
      { name: "@babel/core", spec: "^7.26.0" },
      { name: "path-to-regexp", spec: "0.1.12", parent: "express" },
      { name: "semver", spec: "^7.5.2" },
      { name: "terser", spec: "5.31.0", parent: "webpack" },
    ]);
  });

  test("is empty without an overrides section", () => {
    expect(parsePnpmLockfileOverrides("lockfileVersion: '9.0'\nimporters: {}\n")).toEqual([]);
  });
});

describe("parseNpmOverrides", () => {
  test("nested objects limit rules to their parent, and `.` overrides the parent itself", () => {
    expect(
      parseNpmOverrides({
        foo: "1.0.0",
        "@scope/bar@^2": "2.1.0",
        express: { ".": "4.21.0", "path-to-regexp": "0.1.12", body: { qs: "6.13.0" } },
      }),
    ).toEqual([
      { name: "foo", spec: "1.0.0" },
      { name: "@scope/bar", spec: "2.1.0" },
      { name: "express", spec: "4.21.0" },
      { name: "path-to-regexp", spec: "0.1.12", parent: "express" },
      { name: "qs", spec: "6.13.0", parent: "body" },
    ]);
  });

  test("`$name` takes the project's own range, and is dropped without one", () => {
    expect(parseNpmOverrides({ foo: "$foo", bar: "$bar" }, { foo: "^1.2.0" })).toEqual([
      { name: "foo", spec: "^1.2.0" },
    ]);
  });

  test("is empty for anything but an object", () => {
    expect(parseNpmOverrides(undefined)).toEqual([]);
    expect(parseNpmOverrides(["foo"])).toEqual([]);
  });
});

describe("parseYarnResolutions", () => {
  test("reads the target and its direct parent, keeping scopes together", () => {
    expect(
      parseYarnResolutions({
        foo: "1.0.0",
        "**/bar": "^2.0.0",
        "express/path-to-regexp": "0.1.12",
        "@scope/a/@scope/b": "3.0.0",
        "webpack/**/qs": "6.13.0",
        "baz@npm:^1.0.0": "npm:1.4.0",
        skipped: 1,
      }),
    ).toEqual([
      { name: "foo", spec: "1.0.0" },
      { name: "bar", spec: "^2.0.0" },
      { name: "path-to-regexp", spec: "0.1.12", parent: "express" },
      { name: "@scope/b", spec: "3.0.0", parent: "@scope/a" },
      { name: "qs", spec: "6.13.0" },
      { name: "baz", spec: "npm:1.4.0" },
    ]);
  });
});

describe("rangesOf", () => {
  test("takes a package's range as npm installs it: optional over production over development", () => {
    expect(
      rangesOf({
        devDependencies: { child: "^0.1.0", tool: "^3" },
        dependencies: { child: "^2.0.0", tool: "^4" },
        optionalDependencies: { child: "^1.0.0" },
      }),
    ).toEqual({ child: "^1.0.0", tool: "^4" });
  });
});

describe("projectOverrideRules", () => {
  const withManifest = async (manifest: unknown, run: (root: string) => Promise<void>) => {
    const root = await mkdtemp(join(tmpdir(), "codepulse-overrides-"));
    try {
      await writeFile(join(root, "package.json"), JSON.stringify(manifest));
      await run(root);
    } finally {
      await removeFolder(root);
    }
  };
  const manifest = { overrides: { a: "1.0.0" }, resolutions: { b: "2.0.0" } };

  test("npm reads overrides, Yarn resolutions, Bun both", async () => {
    await withManifest(manifest, async root => {
      const rules = (packageManager: string, targetFile: string) =>
        projectOverrideRules(root, { packageManager, targetFile });
      expect(await rules("npm", "package-lock.json")).toEqual([{ name: "a", spec: "1.0.0" }]);
      expect(await rules("yarn", "yarn.lock")).toEqual([{ name: "b", spec: "2.0.0" }]);
      expect(await rules("bun", "bun.lock")).toEqual([
        { name: "a", spec: "1.0.0" },
        { name: "b", spec: "2.0.0" },
      ]);
      expect(await rules("maven", "pom.xml")).toEqual([]);
    });
  });

  test("is empty without a readable manifest", async () => {
    expect(
      await projectOverrideRules(tmpdir(), { packageManager: "npm", targetFile: "missing/package-lock.json" }),
    ).toEqual([]);
  });
});

describe("applyOverrideRules", () => {
  const graph = (): SnykDependencyGraph => ({
    targetFile: "package.json",
    packageManager: "pnpm",
    rootNodeId: "root",
    packages: [
      { id: "app@1.0.0", name: "app", version: "1.0.0" },
      { id: "lodash@4.17.21", name: "lodash", version: "4.17.21" },
      { id: "semver@6.3.1", name: "semver", version: "6.3.1" },
      { id: "semver@7.6.3", name: "semver", version: "7.6.3" },
      { id: "alias@1.0.0", name: "alias", version: "1.0.0" },
    ],
    nodes: [{ nodeId: "root", pkgId: "app@1.0.0", deps: [], scope: "prod", referenceNodeId: null }],
  });

  test("marks packages by name, within the override's range when it has one", () => {
    const g = graph();
    applyOverrideRules(
      g,
      [
        { name: "lodash", spec: "4.17.21" },
        { name: "semver", spec: "^7.5.2" },
        { name: "alias", spec: "npm:other@1.0.0" },
        { name: "app", spec: "*" },
      ],
      bunSemver,
    );
    expect(Object.fromEntries(g.packages.map(pkg => [pkg.id, pkg.pin ?? null]))).toEqual({
      "app@1.0.0": null,
      "lodash@4.17.21": "override",
      "semver@6.3.1": null,
      "semver@7.6.3": "override",
      "alias@1.0.0": "override",
    });
  });
});

describe("highestSatisfying", () => {
  const versions = ["0.1.7", "0.1.10", "0.1.12", "0.2.0", "1.0.0-beta.1", "1.0.0"];

  test("picks the highest version in range, like pnpm and npm", () => {
    expect(highestSatisfying(versions, "~0.1.7", bunSemver)).toBe("0.1.12");
    expect(highestSatisfying(versions, "0.1.10", bunSemver)).toBe("0.1.10");
    expect(highestSatisfying(versions, "^0.2.0", bunSemver)).toBe("0.2.0");
    expect(highestSatisfying(versions, ">=0.2.0", bunSemver)).toBe("1.0.0");
    expect(highestSatisfying(versions, "^2.0.0", bunSemver)).toBeNull();
  });

  test("skips prereleases unless the range names one", () => {
    expect(highestSatisfying(["1.0.0-beta.1"], ">=0.2.0", bunSemver)).toBeNull();
    expect(highestSatisfying(versions, "1.0.0-beta.1", bunSemver)).toBe("1.0.0-beta.1");
  });
});

describe("markRemovableOverrides", () => {
  /** app → express@4.21.2 → path-to-regexp@0.1.12 (overridden), app → path-to-regexp directly when `direct`. */
  const graph = (direct = false): SnykDependencyGraph => ({
    targetFile: "package.json",
    packageManager: "pnpm",
    rootNodeId: "root",
    packages: [
      { id: "app@1.0.0", name: "app", version: "1.0.0" },
      { id: "express@4.21.2", name: "express", version: "4.21.2" },
      { id: "path-to-regexp@0.1.12", name: "path-to-regexp", version: "0.1.12", pin: "override" },
    ],
    nodes: [
      {
        nodeId: "root",
        pkgId: "app@1.0.0",
        deps: direct ? ["express", "ptr"] : ["express"],
        scope: "prod",
        referenceNodeId: null,
      },
      { nodeId: "express", pkgId: "express@4.21.2", deps: ["ptr"], scope: "prod", referenceNodeId: null },
      { nodeId: "ptr", pkgId: "path-to-regexp@0.1.12", deps: [], scope: "prod", referenceNodeId: null },
    ],
  });
  const lookup = (expressAsks: string | undefined, versions = ["0.1.10", "0.1.12"]) => {
    const calls: string[] = [];
    const registry: RegistryLookup = {
      versions: async name => {
        calls.push(`versions ${name}`);
        return versions;
      },
      dependencies: async (name, version) => {
        calls.push(`dependencies ${name}@${version}`);
        return expressAsks === undefined ? null : { ranges: { "path-to-regexp": expressAsks }, peers: {} };
      },
    };
    return { registry, calls };
  };
  const noRoot = async () => ({});
  const rule: OverrideRule = { name: "path-to-regexp", spec: ">=0.1.12" };
  const removable = (g: SnykDependencyGraph) => g.packages[2].removable ?? false;

  test("is removable when the parent's own range already resolves into the override", async () => {
    const g = graph();
    const { registry, calls } = lookup("~0.1.10");
    await markRemovableOverrides([g], [rule], registry, noRoot, bunSemver);
    expect(removable(g)).toBe(true);
    expect(calls.sort()).toEqual(["dependencies express@4.21.2", "versions path-to-regexp"]);
  });

  test("stays when a parent pins a version outside the override", async () => {
    const g = graph();
    await markRemovableOverrides([g], [rule], lookup("0.1.10").registry, noRoot, bunSemver);
    expect(removable(g)).toBe(false);
  });

  test("stays when the registry can't answer", async () => {
    const g = graph();
    await markRemovableOverrides([g], [rule], lookup(undefined).registry, noRoot, bunSemver);
    expect(removable(g)).toBe(false);
  });

  test("checks the project's own range for a direct dependency", async () => {
    const g = graph(true);
    const { registry } = lookup("~0.1.10");
    await markRemovableOverrides([g], [rule], registry, async () => ({ "path-to-regexp": "0.1.7" }), bunSemver);
    expect(removable(g)).toBe(false);
    const again = graph(true);
    await markRemovableOverrides([again], [rule], registry, async () => ({ "path-to-regexp": "^0.1.10" }), bunSemver);
    expect(removable(again)).toBe(true);
  });

  test("a parent selector only asks that parent", async () => {
    const g = graph(true);
    const { registry, calls } = lookup("~0.1.10");
    await markRemovableOverrides([g], [{ ...rule, parent: "express" }], registry, async () => ({}), bunSemver);
    expect(removable(g)).toBe(true);
    expect(calls).toContain("dependencies express@4.21.2");
  });

  test("aliases are never removable", async () => {
    const g = graph();
    await markRemovableOverrides(
      [g],
      [{ name: "path-to-regexp", spec: "npm:other@1.0.0" }],
      lookup("~0.1.10").registry,
      noRoot,
      bunSemver,
    );
    expect(removable(g)).toBe(false);
  });

  test("an exact pin is removable only while its parents already resolve to that version", async () => {
    const exact: OverrideRule = { name: "path-to-regexp", spec: "0.1.12" };
    const g = graph();
    await markRemovableOverrides([g], [exact], lookup("~0.1.10").registry, noRoot, bunSemver);
    expect(removable(g)).toBe(true);
    const newer = graph();
    await markRemovableOverrides(
      [newer],
      [exact],
      lookup("~0.1.10", ["0.1.10", "0.1.12", "0.1.13"]).registry,
      noRoot,
      bunSemver,
    );
    expect(removable(newer)).toBe(false);
  });

  test("peer-only parents follow the others, and decide only when every parent is a peer", async () => {
    // app → express → ptr, and a plugin that only peers on ptr (like update-browserslist-db on browserslist).
    const withPlugin = (viaExpress: boolean): SnykDependencyGraph => {
      const g = graph();
      g.packages.push({ id: "plugin@1.0.0", name: "plugin", version: "1.0.0" });
      g.nodes[0].deps = viaExpress ? ["express", "plugin"] : ["plugin"];
      if (!viaExpress) g.nodes = g.nodes.filter(node => node.nodeId !== "express");
      g.nodes.push({ nodeId: "plugin", pkgId: "plugin@1.0.0", deps: ["ptr"], scope: "prod", referenceNodeId: null });
      return g;
    };
    const registry = (pluginPeer: string): RegistryLookup => ({
      versions: async () => ["0.1.10", "0.1.12"],
      dependencies: async (name): Promise<PackageRanges> =>
        name === "plugin"
          ? { ranges: {}, peers: { "path-to-regexp": pluginPeer } }
          : { ranges: { "path-to-regexp": "~0.1.10" }, peers: {} },
    });
    const g = withPlugin(true);
    await markRemovableOverrides([g], [rule], registry("0.1.10"), noRoot, bunSemver);
    expect(removable(g)).toBe(true);
    const peersOnly = withPlugin(false);
    await markRemovableOverrides([peersOnly], [rule], registry("0.1.10"), noRoot, bunSemver);
    expect(removable(peersOnly)).toBe(false);
    const peersOnlyInRange = withPlugin(false);
    await markRemovableOverrides([peersOnlyInRange], [rule], registry(">=0.1.0"), noRoot, bunSemver);
    expect(removable(peersOnlyInRange)).toBe(true);
  });
});
