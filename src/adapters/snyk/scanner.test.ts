import { afterEach, describe, expect, test } from "bun:test";
import { chmod, copyFile, mkdir, mkdtemp, readFile, realpath, rename, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { SNYK_BANNER } from "../../core/snyk/banner";
import type { SnykDependencyGraph, SnykScanResult } from "../../core/snyk/types";
import { makeSnykFinding, makeSnykScan } from "../../testing/fixtures";
import { removeFolder } from "../../testing/remove-folder";
import { pause, waitFor } from "../../testing/wait";
import { closeProviderCaches } from "../cache/sha-sqlite-cache";
import { SnykCache } from "./cache";
import {
  applyManifestScopes,
  isSnykAuthFailure,
  killSnykProcessGroup,
  parseSnykProjectFailures,
  removeOrphanedScanWorktrees,
  runSnykCommand,
  type SnykCommandResult,
  type SnykCommandRunner,
  scanSnykCommit,
} from "./scanner";

const SHA = "a".repeat(40);
const roots: string[] = [];

afterEach(async () => {
  for (const path of roots) {
    closeProviderCaches(path);
    closeProviderCaches(join(path, "cache"));
  }
  await Promise.all(roots.splice(0).map(path => removeFolder(path)));
});

async function root(): Promise<string> {
  const path = await mkdtemp(join(tmpdir(), "codepulse-snyk-scanner-test-"));
  roots.push(path);
  return path;
}

async function runLocal(command: string[], cwd: string): Promise<string> {
  const child = Bun.spawn(command, { cwd, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (exitCode !== 0) throw new Error(`${command.join(" ")} failed: ${stderr.trim()}`);
  return stdout.trim();
}

const restoreEnv = (name: string, value: string | undefined) => {
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
};

async function fakeSnyk(binPath: string, script: string, local = false): Promise<Record<string, string | undefined>> {
  await mkdir(binPath, { recursive: true });
  const packagePath = local ? join(binPath, "..", "snyk") : join(binPath, "node_modules", "snyk");
  await mkdir(packagePath, { recursive: true });
  const entryPath = join(packagePath, "cli.js");
  await writeFile(join(packagePath, "package.json"), JSON.stringify({ bin: { snyk: "cli.js" } }));
  await writeFile(entryPath, script);
  if (process.platform === "win32") {
    await copyFile(process.execPath, join(binPath, "node.exe"));
    const relativeEntry = local ? "..\\snyk\\cli.js" : "node_modules\\snyk\\cli.js";
    await writeFile(join(binPath, "snyk.cmd"), `@echo off\r\n"%~dp0node.exe" "%~dp0${relativeEntry}" %*\r\n`);
  } else {
    const executable = join(binPath, "snyk");
    await writeFile(executable, '#!/bin/sh\nexec "$FAKE_SNYK_BUN" "$FAKE_SNYK_ENTRY" "$@"\n');
    await chmod(executable, 0o755);
  }
  return {
    ...process.env,
    PATH: `${binPath}${delimiter}${process.env.PATH ?? ""}`,
    FAKE_SNYK_BUN: process.execPath,
    FAKE_SNYK_ENTRY: entryPath,
  };
}

async function waitForFile(path: string): Promise<string> {
  return (await waitFor(async () => ({ text: await readFile(path, "utf8") }), { what: path, timeoutMs: 20_000 })).text;
}

const depGraphBlock = (
  packageManager: string,
  target: string,
  pkgs: Array<{ id: string; info: { name: string; version: string } }>,
  nodes: Array<{ nodeId: string; pkgId: string; deps: Array<{ nodeId: string }>; info?: unknown }>,
  rootNodeId = "root",
) =>
  `DepGraph data:\n${JSON.stringify({ schemaVersion: "1.3.0", pkgManager: { name: packageManager }, pkgs, graph: { rootNodeId, nodes } })}\nDepGraph target:\n${target}\nDepGraph end\n`;

const dependencyGraph = (packageManager = "yarn", target = "yarn.lock") =>
  depGraphBlock(
    packageManager,
    target,
    [
      { id: "fixture@1.0.0", info: { name: "fixture", version: "1.0.0" } },
      { id: "dep@1.0.0", info: { name: "dep", version: "1.0.0" } },
    ],
    [
      { nodeId: "root", pkgId: "fixture@1.0.0", deps: [{ nodeId: "dep" }] },
      { nodeId: "dep", pkgId: "dep@1.0.0", deps: [], info: { labels: { scope: "prod" } } },
    ],
  );

const snykFindings = (packageManager: string, displayTargetFile: string, vulnerabilities: unknown[] = []) =>
  JSON.stringify({ packageManager, displayTargetFile, vulnerabilities });

async function dependencyFixture(files: Record<string, string>) {
  const testRoot = await root();
  const repoPath = join(testRoot, "repo");
  await mkdir(repoPath);
  let worktreePath = "";
  const calls: { command: string[]; cwd: string }[] = [];
  const output: { findings: SnykCommandResult; graph: SnykCommandResult; bun: SnykCommandResult } = {
    findings: { stdout: snykFindings("yarn", "yarn.lock"), exitCode: 0 },
    graph: { stdout: dependencyGraph(), exitCode: 0 },
    bun: { stdout: "", exitCode: 0 },
  };
  const runner: SnykCommandRunner = async (command, options) => {
    calls.push({ command, cwd: options.cwd });
    if (command[1] === "rev-parse") return { stdout: SHA, exitCode: 0 };
    if (command[1] === "worktree" && command[2] === "add") {
      worktreePath = command[4];
      await mkdir(worktreePath);
      for (const [path, content] of Object.entries(files)) {
        await mkdir(dirname(join(worktreePath, path)), { recursive: true });
        await writeFile(join(worktreePath, path), content);
      }
    }
    if (command[1] === "ls-files") return { stdout: Object.keys(files).join("\0"), exitCode: 0 };
    if (command[0] === "bun") {
      if (output.bun.exitCode === 0) await writeFile(join(options.cwd, "yarn.lock"), "# yarn lockfile v1\n");
      return output.bun;
    }
    if (command[0] === "snyk") return command.includes("--print-graph") ? output.graph : output.findings;
    return { stdout: "", exitCode: 0 };
  };
  const scan = (
    opts: Partial<Parameters<typeof scanSnykCommit>[1]> = {},
    req: Partial<Parameters<typeof scanSnykCommit>[0]> = {},
  ) =>
    scanSnykCommit({ repoPath, sha: SHA, ...req }, { cacheRoot: join(testRoot, "cache"), runCommand: runner, ...opts });
  return {
    repoPath,
    cacheRoot: join(testRoot, "cache"),
    runner,
    output,
    calls,
    worktreePath: () => worktreePath,
    scan,
  };
}

describe("scanSnykCommit", () => {
  test("scans an exact commit with real git and a PATH-resolved Snyk executable", async () => {
    const testRoot = await root();
    const repoPath = join(testRoot, "repo");
    const binPath = join(testRoot, "bin space & (literal) %PATH% 'quote'");
    const cacheRoot = join(testRoot, "cache");
    const capturePath = join(testRoot, "snyk-capture.txt");
    await Promise.all([mkdir(repoPath), mkdir(binPath)]);
    await runLocal(["git", "init"], repoPath);
    await runLocal(["git", "config", "user.name", "Scanner Test"], repoPath);
    await runLocal(["git", "config", "user.email", "scanner@example.test"], repoPath);
    await writeFile(join(repoPath, "marker.txt"), "target commit\n");
    await runLocal(["git", "add", "marker.txt"], repoPath);
    await runLocal(["git", "commit", "-m", "target"], repoPath);
    const targetSha = await runLocal(["git", "rev-parse", "HEAD"], repoPath);
    await writeFile(join(repoPath, "marker.txt"), "current checkout\n");
    await runLocal(["git", "commit", "-am", "current"], repoPath);
    const snapshotRepo = async () => ({
      sha: await runLocal(["git", "rev-parse", "HEAD"], repoPath),
      branch: await runLocal(["git", "branch", "--show-current"], repoPath),
      status: await runLocal(["git", "status", "--porcelain"], repoPath),
      marker: await readFile(join(repoPath, "marker.txt"), "utf8"),
      worktrees: await runLocal(["git", "worktree", "list", "--porcelain"], repoPath),
    });
    const checkoutBefore = await snapshotRepo();
    const fixtureEnv = await fakeSnyk(
      binPath,
      `const { writeFileSync } = require("node:fs");
const git = (...args) => Bun.spawnSync(["git", ...args]);
writeFileSync(process.env.FAKE_SNYK_CAPTURE, [
  "sha=" + git("rev-parse", "HEAD").stdout.toString().trim(),
  "detached=" + (git("symbolic-ref", "-q", "HEAD").exitCode !== 0),
  "marker=" + git("show", "HEAD:marker.txt").stdout.toString().trim(),
  "token=" + process.env.SNYK_TOKEN,
  "args=" + process.argv.slice(2).join(" "),
].join("\\n"));
console.log(JSON.stringify({vulnerabilities:[{id:"SNYK-INTEGRATION",severity:"high",packageName:"dep",version:"1.0.0"}]}));
process.exit(1);`,
    );
    const envKeys = [
      "PATH",
      "CODEPULSE_TEST_SNYK_TOKEN",
      "FAKE_SNYK_CAPTURE",
      "FAKE_SNYK_BUN",
      "FAKE_SNYK_ENTRY",
    ] as const;
    const saved = Object.fromEntries(envKeys.map(k => [k, process.env[k]]));
    let result: SnykScanResult;
    try {
      Object.assign(process.env, {
        PATH: fixtureEnv.PATH,
        FAKE_SNYK_BUN: fixtureEnv.FAKE_SNYK_BUN,
        FAKE_SNYK_ENTRY: fixtureEnv.FAKE_SNYK_ENTRY,
        CODEPULSE_TEST_SNYK_TOKEN: "custom-token-value",
        FAKE_SNYK_CAPTURE: capturePath,
      });
      result = await scanSnykCommit(
        { repoPath, sha: targetSha, token: async () => process.env.CODEPULSE_TEST_SNYK_TOKEN ?? "" },
        { cacheRoot },
      );
    } finally {
      for (const k of envKeys) restoreEnv(k, saved[k]);
    }
    expect(result.sha).toBe(targetSha);
    expect(result.counts.high).toBe(1);
    expect((await readFile(capturePath, "utf8")).trim().split("\n")).toEqual([
      `sha=${targetSha}`,
      "detached=true",
      "marker=target commit",
      "token=custom-token-value",
      "args=test --json --all-projects --dev",
    ]);
    expect(await new SnykCache({ root: cacheRoot }).read(repoPath, targetSha)).toEqual(result);
    expect(await snapshotRepo()).toEqual(checkoutBefore);
  });

  test("scans a detached worktree and caches exit 1 results", async () => {
    const cacheRoot = await root();
    const commands: { command: string[]; cwd: string; hasSignal: boolean }[] = [];
    const runner: SnykCommandRunner = async (command, options) => {
      commands.push({ command, cwd: options.cwd, hasSignal: !!options.signal });
      if (command[1] === "rev-parse") return { stdout: `${SHA}\n`, exitCode: 0 };
      if (command[0] === "snyk")
        return {
          stdout: JSON.stringify({
            vulnerabilities: [{ id: "SNYK-1", severity: "high", packageName: "dep", version: "1.0.0" }],
          }),
          exitCode: 1,
        };
      return { stdout: "", exitCode: 0 };
    };
    const result = await scanSnykCommit(
      { repoPath: "/repo", sha: SHA.slice(0, 8), signal: new AbortController().signal },
      { cacheRoot, runCommand: runner, now: () => new Date("2026-08-21T10:00:00.000Z") },
    );
    expect(result.sha).toBe(SHA);
    expect(result.counts.high).toBe(1);
    expect(commands.find(c => c.command[0] === "snyk")?.command).toEqual([
      "snyk",
      "test",
      "--json",
      "--all-projects",
      "--dev",
    ]);
    expect(commands.find(c => c.command[0] === "snyk")?.cwd).toContain("codepulse-snyk-");
    expect(commands.some(c => c.command.slice(0, 4).join(" ") === "git worktree remove --force")).toBe(true);
    expect(await new SnykCache({ root: cacheRoot }).read("/repo", SHA)).toEqual(result);
  });

  test("cleans up and preserves an old cache entry when Snyk exits 2", async () => {
    const cacheRoot = await root();
    const cache = new SnykCache({ root: cacheRoot });
    const old = makeSnykScan({ sha: SHA, scannedAt: "2026-08-20T10:00:00.000Z", findings: [] });
    await cache.write("/repo", old);
    const commands: string[][] = [];
    const runner: SnykCommandRunner = async command => {
      commands.push(command);
      if (command[1] === "rev-parse") return { stdout: SHA, exitCode: 0 };
      if (command[0] === "snyk") return { stdout: "sensitive raw output", exitCode: 2 };
      return { stdout: "", exitCode: 0 };
    };
    await expect(
      scanSnykCommit({ repoPath: "/repo", sha: SHA, force: true }, { cacheRoot, runCommand: runner }),
    ).rejects.toThrow("Snyk scan failed.");
    expect(commands.some(c => c.slice(0, 4).join(" ") === "git worktree remove --force")).toBe(true);
    expect(await cache.read("/repo", SHA)).toEqual(old);
  });

  test("no supported project fails with the same words as the Dependencies tab", async () => {
    const runner: SnykCommandRunner = async command =>
      command[1] === "rev-parse"
        ? { stdout: SHA, exitCode: 0 }
        : command[0] === "snyk"
          ? { stdout: "", exitCode: 3 }
          : { stdout: "", exitCode: 0 };
    await expect(
      scanSnykCommit({ repoPath: "/repo", sha: SHA, force: true }, { cacheRoot: await root(), runCommand: runner }),
    ).rejects.toThrow(SNYK_BANNER.noDependencyProject);
  });

  test("a scan where every project failed names each manifest with Snyk's reason", async () => {
    const runner: SnykCommandRunner = async (command, options) => {
      if (command[1] === "rev-parse") return { stdout: SHA, exitCode: 0 };
      if (command[0] === "snyk")
        return {
          stdout: JSON.stringify({
            ok: false,
            error: `Failed to get dependencies for all 1 potential projects.\n\n${options.cwd}/api/requirements.txt:\nSomething went wrong getting dependencies`,
          }),
          exitCode: 2,
        };
      return { stdout: "", exitCode: 0 };
    };
    await expect(
      scanSnykCommit({ repoPath: "/repo", sha: SHA, force: true }, { cacheRoot: await root(), runCommand: runner }),
    ).rejects.toThrow(
      "Snyk could not resolve any project.\napi/requirements.txt: Something went wrong getting dependencies",
    );
  });

  test.each([
    { rescan: true, kept: false },
    { rescan: false, kept: true },
  ])("a partial result replaces a complete snapshot only on a manual rescan (%o)", async ({ rescan, kept }) => {
    const cacheRoot = await root();
    const cache = new SnykCache({ root: cacheRoot });
    const complete = makeSnykScan({
      sha: SHA,
      scannedAt: "2026-08-20T10:00:00.000Z",
      findings: [
        makeSnykFinding({
          id: "SNYK-OLD",
          title: "Old",
          dependency: "dep",
          fixedVersion: null,
          project: "working",
          targetFile: null,
          cves: undefined,
        }),
      ],
    });
    if (rescan) await cache.write("/repo", complete);
    const runner: SnykCommandRunner = async command => {
      if (command[1] === "rev-parse") return { stdout: SHA, exitCode: 0 };
      if (command[0] === "snyk") {
        if (!rescan) await cache.write("/repo", complete);
        return {
          stdout: JSON.stringify([{ error: "unsupported project" }, { projectName: "working", vulnerabilities: [] }]),
          exitCode: 2,
        };
      }
      return { stdout: "", exitCode: 0 };
    };
    const scan = scanSnykCommit({ repoPath: "/repo", sha: SHA, force: rescan }, { cacheRoot, runCommand: runner });
    if (kept) {
      await expect(scan).rejects.toThrow("Partial scan. Kept last complete snapshot.");
      expect(await cache.read("/repo", SHA)).toEqual(complete);
    } else {
      const result = await scan;
      expect(result).toMatchObject({ partial: true, failedProjects: 1 });
      expect(await cache.read("/repo", SHA)).toEqual(result);
    }
  });

  test("caches successful projects from partial exit 2 output", async () => {
    const cacheRoot = await root();
    const runner: SnykCommandRunner = async command => {
      if (command[1] === "rev-parse") return { stdout: SHA, exitCode: 0 };
      if (command[0] === "snyk")
        return {
          stdout: JSON.stringify([
            { error: "unsupported project" },
            {
              projectName: "working",
              vulnerabilities: [{ id: "SNYK-1", severity: "high", packageName: "dep", version: "1.0.0" }],
            },
          ]),
          exitCode: 2,
        };
      return { stdout: "", exitCode: 0 };
    };
    const result = await scanSnykCommit({ repoPath: "/repo", sha: SHA }, { cacheRoot, runCommand: runner });
    expect(result).toMatchObject({ partial: true, failedProjects: 1, counts: { high: 1 } });
    expect(await new SnykCache({ root: cacheRoot }).read("/repo", SHA)).toEqual(result);
  });

  test("converts Bun only in the worktree, scans sequentially with dev dependencies and caches graphs", async () => {
    const f = await dependencyFixture({
      "package.json": '{"packageManager":"bun@1.4.3"}',
      "bun.lock": "committed lockfile",
    });
    const result = await f.scan({ which: () => process.execPath });
    expect(result.includesDev).toBe(true);
    expect(result.dependencyProjects).toMatchObject([
      {
        targetFile: "bun.lock",
        packageManager: "bun",
        status: "scanned",
        reason: null,
        graphs: [{ targetFile: "yarn.lock" }],
      },
    ]);
    expect(f.calls.filter(c => c.command[0] !== "git").map(c => c.command)).toEqual([
      ["bun", "install", "--yarn", "--frozen-lockfile", "--ignore-scripts"],
      ["snyk", "test", "--json", "--all-projects", "--dev"],
      ["snyk", "test", "--print-graph", "--all-projects", "--dev"],
    ]);
    expect(f.calls.filter(c => c.command[0] !== "git").every(c => c.cwd === f.worktreePath())).toBe(true);
    expect(await new SnykCache({ root: f.cacheRoot }).read(f.repoPath, SHA)).toEqual(result);
    await expect(stat(join(f.repoPath, "yarn.lock"))).rejects.toMatchObject({ code: "ENOENT" });
    await expect(stat(f.worktreePath())).rejects.toMatchObject({ code: "ENOENT" });
    const callCount = f.calls.length;
    expect(await f.scan()).toEqual(result);
    expect(f.calls.length).toBe(callCount + 1);
  });

  test("groups pnpm workspace graphs under the committed lockfile without running pnpm", async () => {
    const f = await dependencyFixture({
      "package.json": '{"packageManager":"pnpm@10.0.0"}',
      "pnpm-lock.yaml": "lockfileVersion: 9",
      "pnpm-workspace.yaml": "packages: [packages/*]",
      "packages/a/package.json": "{}",
      "packages/b/package.json": "{}",
    });
    f.output.findings.stdout = snykFindings("pnpm", "pnpm-lock.yaml");
    f.output.graph.stdout =
      dependencyGraph("pnpm", "packages/a/package.json") + dependencyGraph("pnpm", "packages/b/package.json");
    const result = await f.scan();
    expect(result.dependencyProjects).toHaveLength(1);
    expect(result.dependencyProjects[0]).toMatchObject({
      targetFile: "pnpm-lock.yaml",
      packageManager: "pnpm",
      status: "scanned",
    });
    expect(result.dependencyProjects[0].graphs.map(g => g.targetFile)).toEqual([
      "packages/a/package.json",
      "packages/b/package.json",
    ]);
    expect(f.calls.filter(c => c.command[0] !== "git").map(c => c.command[0])).toEqual(["snyk", "snyk"]);
  });

  test("marks packages the pnpm lockfile overrides, for workspace graphs too", async () => {
    const f = await dependencyFixture({
      "package.json": '{"packageManager":"pnpm@10.0.0"}',
      "pnpm-lock.yaml": "lockfileVersion: '9.0'\n\noverrides:\n  dep: ^1.0.0\n  other: 2.0.0\n\nimporters:\n  .: {}\n",
      "pnpm-workspace.yaml": "packages: [packages/*]",
      "packages/a/package.json": "{}",
    });
    f.output.findings.stdout = snykFindings("pnpm", "pnpm-lock.yaml");
    f.output.graph.stdout = dependencyGraph("pnpm", "packages/a/package.json");
    const result = await f.scan();
    expect(result.dependencyProjects[0].graphs[0].packages).toEqual([
      { id: "fixture@1.0.0", name: "fixture", version: "1.0.0" },
      { id: "dep@1.0.0", name: "dep", version: "1.0.0", pin: "override" },
    ]);
    expect(await new SnykCache({ root: f.cacheRoot }).read(f.repoPath, SHA)).toEqual(result);
  });

  test.each([
    [
      "pnpm",
      {
        "package.json": '{"packageManager":"pnpm@10.0.0","dependencies":{"dep":"^1.0.0"}}',
        "pnpm-lock.yaml": "lockfileVersion: '9.0'\n\noverrides:\n  dep: '>=1.0.0'\n",
      },
      "pnpm-lock.yaml",
      "package.json",
      ["0.9.0", "1.0.0"],
    ],
    [
      "npm",
      {
        "package.json": '{"dependencies":{"dep":"^1.0.0"},"overrides":{"dep":"$dep"}}',
        "package-lock.json": '{"lockfileVersion":3}',
      },
      "package-lock.json",
      "package-lock.json",
      ["1.0.0"],
    ],
  ] as const)(
    "asks the registry whether a %s override could go",
    async (pm, files, lockfile, graphTarget, versions) => {
      const f = await dependencyFixture(files);
      f.output.findings.stdout = snykFindings(pm, lockfile);
      f.output.graph.stdout = dependencyGraph(pm, graphTarget);
      const views: string[] = [];
      const runner: SnykCommandRunner = async (command, options) => {
        if (command[0] !== pm) return f.runner(command, options);
        if (command[1] === "--version") return { stdout: "10.0.0\n", exitCode: 0 };
        views.push(command.join(" "));
        return { stdout: JSON.stringify(versions), exitCode: 0 };
      };
      const result = await f.scan({ runCommand: runner, which: name => (name === pm ? `/bin/${pm}` : null) });
      expect(result.dependencyProjects[0].graphs[0].packages[1]).toEqual({
        id: "dep@1.0.0",
        name: "dep",
        version: "1.0.0",
        pin: "override",
        removable: true,
      });
      expect(views).toEqual([`${pm} view dep versions --json`]);
    },
  );

  test("marks Yarn resolutions without a registry tool and scans native Yarn v1 without yarn", async () => {
    const f = await dependencyFixture({
      "package.json": '{"resolutions":{"**/dep":"1.0.0"},"overrides":{"fixture":"2.0.0"}}',
      "yarn.lock": "# yarn lockfile v1\n",
    });
    const result = await f.scan({ which: () => null });
    expect(result.dependencyProjects[0]).toMatchObject({
      targetFile: "yarn.lock",
      packageManager: "yarn",
      status: "scanned",
    });
    expect(result.dependencyProjects[0].graphs[0].packages).toEqual([
      { id: "fixture@1.0.0", name: "fixture", version: "1.0.0" },
      { id: "dep@1.0.0", name: "dep", version: "1.0.0", pin: "override" },
    ]);
    expect(f.calls.some(c => c.command[0] === "yarn")).toBe(false);
  });

  test("matches the nearest project, including Yarn 2-4 graphs", async () => {
    const f = await dependencyFixture({
      "package.json": "{}",
      "bun.lock": "lock",
      "a/package.json": "{}",
      "a/yarn.lock": "# yarn lockfile v1\n",
      "modern/package.json": '{"packageManager":"yarn@4.0.0"}',
      "modern/yarn.lock": "__metadata:\n  version: 8\n",
    });
    f.output.graph.stdout =
      dependencyGraph() + dependencyGraph("yarn", "a/yarn.lock") + dependencyGraph("yarn", "modern/yarn.lock");
    const result = await f.scan({ which: () => process.execPath });
    expect(result.dependencyProjects.map(p => [p.targetFile, p.graphs.map(g => g.targetFile)])).toEqual([
      ["bun.lock", ["yarn.lock"]],
      ["a/yarn.lock", ["a/yarn.lock"]],
      ["modern/yarn.lock", ["modern/yarn.lock"]],
    ]);
  });

  test("captures npm graphs from package-lock.json without running npm, with package.json scopes", async () => {
    const f = await dependencyFixture({
      "package.json": '{"devDependencies":{"dep":"1.0.0"}}',
      "package-lock.json": "{}",
    });
    f.output.findings.stdout = snykFindings("npm", "package-lock.json");
    f.output.graph.stdout = dependencyGraph("npm", "package-lock.json");
    const result = await f.scan({ which: () => null });
    expect(result.dependencyProjects).toMatchObject([
      {
        targetFile: "package-lock.json",
        packageManager: "npm",
        status: "scanned",
        graphs: [{ targetFile: "package-lock.json", packageManager: "npm" }],
      },
    ]);
    expect(result.dependencyProjects[0].graphs[0].nodes.find(n => n.nodeId === "dep")?.scope).toBe("dev");
    expect(f.calls.filter(c => c.command[0] !== "git").map(c => c.command[0])).toEqual(["snyk", "snyk"]);
  });

  test("marks Maven packages an in-repo parent's dependencyManagement pins", async () => {
    const graph = depGraphBlock(
      "maven",
      "core/pom.xml",
      [
        { id: "x:core@1.0", info: { name: "x:core", version: "1.0" } },
        { id: "x:lib@1.0", info: { name: "x:lib", version: "1.0" } },
        { id: "x:api@2.0", info: { name: "x:api", version: "2.0" } },
      ],
      [
        { nodeId: "root-node", pkgId: "x:core@1.0", deps: [{ nodeId: "x:lib:jar:1.0:compile" }] },
        { nodeId: "x:lib:jar:1.0:compile", pkgId: "x:lib@1.0", deps: [{ nodeId: "x:api:jar:2.0:compile" }] },
        { nodeId: "x:api:jar:2.0:compile", pkgId: "x:api@2.0", deps: [] },
      ],
      "root-node",
    );
    const f = await dependencyFixture({
      "pom.xml": `<project><groupId>x</groupId><artifactId>parent</artifactId><version>1.0</version><properties><api.version>2.0</api.version></properties><dependencyManagement><dependencies><dependency><groupId>x</groupId><artifactId>api</artifactId><version>\${api.version}</version></dependency><dependency><groupId>x</groupId><artifactId>lib</artifactId><version>1.0</version></dependency></dependencies></dependencyManagement></project>`,
      "core/pom.xml":
        "<project><parent><groupId>x</groupId><artifactId>parent</artifactId><version>1.0</version></parent><artifactId>core</artifactId></project>",
    });
    f.output.findings.stdout = JSON.stringify([
      { packageManager: "maven", displayTargetFile: "pom.xml", vulnerabilities: [] },
      { packageManager: "maven", displayTargetFile: "core/pom.xml", vulnerabilities: [] },
    ]);
    f.output.graph.stdout = graph;
    const result = await f.scan({ which: c => (c.startsWith("mvn") ? c : null) });
    const core = result.dependencyProjects.find(p => p.targetFile === "core/pom.xml");
    expect(core?.graphs[0].packages.map(pkg => [pkg.name, pkg.pin ?? null])).toEqual([
      ["x:core", null],
      ["x:lib", null],
      ["x:api", "managed"],
    ]);
    expect(await new SnykCache({ root: f.cacheRoot }).read(f.repoPath, SHA)).toEqual(result);
  });

  test("marks a Maven pin removable when the POM of the dependency that brings it in the local repository asks for that version", async () => {
    const graph = depGraphBlock(
      "maven",
      "pom.xml",
      [
        { id: "x:core@1.0", info: { name: "x:core", version: "1.0" } },
        { id: "y:lib@1.0", info: { name: "y:lib", version: "1.0" } },
        { id: "x:api@2.0", info: { name: "x:api", version: "2.0" } },
      ],
      [
        { nodeId: "root-node", pkgId: "x:core@1.0", deps: [{ nodeId: "y:lib:jar:1.0:compile" }] },
        { nodeId: "y:lib:jar:1.0:compile", pkgId: "y:lib@1.0", deps: [{ nodeId: "x:api:jar:2.0:compile" }] },
        { nodeId: "x:api:jar:2.0:compile", pkgId: "x:api@2.0", deps: [] },
      ],
      "root-node",
    );
    const f = await dependencyFixture({
      "pom.xml":
        "<project><groupId>x</groupId><artifactId>core</artifactId><version>1.0</version><dependencyManagement><dependencies><dependency><groupId>x</groupId><artifactId>api</artifactId><version>2.0</version></dependency></dependencies></dependencyManagement></project>",
    });
    const repository = await root();
    await mkdir(join(repository, "y", "lib", "1.0"), { recursive: true });
    await writeFile(
      join(repository, "y", "lib", "1.0", "lib-1.0.pom"),
      "<project><groupId>y</groupId><artifactId>lib</artifactId><version>1.0</version><dependencies><dependency><groupId>x</groupId><artifactId>api</artifactId><version>2.1</version></dependency></dependencies></project>",
    );
    f.output.findings.stdout = JSON.stringify([
      { packageManager: "maven", displayTargetFile: "pom.xml", vulnerabilities: [] },
    ]);
    f.output.graph.stdout = graph;
    const result = await f.scan({ which: c => (c.startsWith("mvn") ? c : null), mavenRepository: repository });
    expect(result.dependencyProjects[0]?.graphs[0]?.packages.find(pkg => pkg.name === "x:api")).toMatchObject({
      pin: "managed",
      removable: true,
    });
    expect(await new SnykCache({ root: f.cacheRoot }).read(f.repoPath, SHA)).toEqual(result);
  });

  test("captures Maven graphs per pom.xml by exact path, with scopes from node IDs", async () => {
    const mavenGraph = (target: string, artifact: string) =>
      depGraphBlock(
        "maven",
        target,
        [
          { id: `x:${artifact}@1.0`, info: { name: `x:${artifact}`, version: "1.0" } },
          { id: "junit:junit@4.13", info: { name: "junit:junit", version: "4.13" } },
          { id: "x:api@1.0", info: { name: "x:api", version: "1.0" } },
        ],
        [
          {
            nodeId: "root-node",
            pkgId: `x:${artifact}@1.0`,
            deps: [{ nodeId: "junit:junit:jar:4.13:test" }, { nodeId: "x:api:jar:1.0:provided" }],
          },
          { nodeId: "junit:junit:jar:4.13:test", pkgId: "junit:junit@4.13", deps: [] },
          { nodeId: "x:api:jar:1.0:provided", pkgId: "x:api@1.0", deps: [] },
        ],
        "root-node",
      );
    const f = await dependencyFixture({ "pom.xml": "<project/>", "core/pom.xml": "<project/>" });
    f.output.findings.stdout = JSON.stringify([
      { packageManager: "maven", displayTargetFile: "pom.xml", vulnerabilities: [] },
      { packageManager: "maven", displayTargetFile: "core/pom.xml", vulnerabilities: [] },
    ]);
    f.output.graph.stdout = mavenGraph("pom.xml", "parent") + mavenGraph("core/pom.xml", "core");
    const result = await f.scan({ which: c => (c.startsWith("mvn") ? c : null) });
    expect(
      result.dependencyProjects.map(p => [p.targetFile, p.packageManager, p.status, p.graphs.map(g => g.targetFile)]),
    ).toEqual([
      ["core/pom.xml", "maven", "scanned", ["core/pom.xml"]],
      ["pom.xml", "maven", "scanned", ["pom.xml"]],
    ]);
    expect(result.dependencyProjects[0].graphs[0].nodes.map(n => n.scope)).toEqual(["unknown", "dev", "prod"]);
    expect(await new SnykCache({ root: f.cacheRoot }).read(f.repoPath, SHA)).toEqual(result);
  });

  test("skips Maven projects without mvn or a wrapper; a tracked wrapper is enough", async () => {
    const wrapper = process.platform === "win32" ? "mvnw.cmd" : "mvnw";
    const findings = snykFindings("maven", "pom.xml");
    const bare = await dependencyFixture({ "pom.xml": "<project/>" });
    bare.output.findings.stdout = findings;
    const skipped = await bare.scan({ which: () => null });
    expect(skipped.dependencyProjects).toEqual([
      {
        targetFile: "pom.xml",
        packageManager: "maven",
        status: "skipped",
        graphs: [],
        reason: "Maven not found on PATH. Install Maven or commit the Maven Wrapper (mvnw) to scan pom.xml.",
      },
    ]);
    expect(bare.calls.some(c => c.command.includes("--print-graph"))).toBe(false);

    const wrapped = await dependencyFixture({ "pom.xml": "<project/>", [wrapper]: "" });
    wrapped.output.findings.stdout = findings;
    wrapped.output.graph.stdout = "";
    const failed = await wrapped.scan({ which: () => null });
    expect(wrapped.calls.some(c => c.command.includes("--print-graph"))).toBe(true);
    expect(failed.dependencyProjects[0]).toMatchObject({ status: "failed", graphs: [] });
  });

  test("a pom.xml without a graph names Java and Maven, and never claims a JavaScript graph", async () => {
    const f = await dependencyFixture({ "pom.xml": "<project/>", "web/package.json": "{}", "web/yarn.lock": "" });
    f.output.graph.stdout = dependencyGraph("yarn", "web/yarn.lock");
    const result = await f.scan({ which: () => "mvn" });
    expect(result.dependencyProjects).toMatchObject([
      { targetFile: "web/yarn.lock", status: "scanned", graphs: [{ targetFile: "web/yarn.lock" }] },
      {
        targetFile: "pom.xml",
        status: "failed",
        graphs: [],
        reason:
          "Snyk returned no dependency graph for this pom.xml. Check that Java and Maven can resolve its dependencies, then rescan.",
      },
    ]);
  });

  test("keeps existing vulnerability-only scans for unsupported dependency managers", async () => {
    const f = await dependencyFixture({ Gemfile: "", "Gemfile.lock": "" });
    f.output.findings.stdout = snykFindings("rubygems", "Gemfile.lock");
    const result = await f.scan();
    expect(result.dependencyProjects).toEqual([]);
    expect(f.calls.filter(c => c.command[0] === "snyk")).toHaveLength(1);
  });

  test("missing Bun reports an actionable error instead of accepting npm fallback as a clean scan", async () => {
    const f = await dependencyFixture({ "package.json": "{}", "bun.lock": "lock" });
    f.output.findings.stdout = snykFindings("npm", "package.json");
    await expect(f.scan({ which: () => null })).rejects.toThrow("Bun not found on PATH. Install Bun to scan bun.lock.");
    expect(f.calls.some(c => c.command[0] === "bun" || c.command.includes("--print-graph"))).toBe(false);
    expect(await new SnykCache({ root: f.cacheRoot }).read(f.repoPath, SHA)).toBeNull();
    await expect(stat(f.worktreePath())).rejects.toMatchObject({ code: "ENOENT" });
  });

  test("retains successful projects when a Bun project is skipped", async () => {
    const f = await dependencyFixture({
      "package.json": "{}",
      "bun.lock": "lock",
      "a/package.json": "{}",
      "a/pnpm-lock.yaml": "lockfileVersion: 9",
    });
    f.output.findings = {
      stdout: JSON.stringify([
        { packageManager: "npm", displayTargetFile: "package.json", vulnerabilities: [] },
        {
          packageManager: "pnpm",
          displayTargetFile: "a/pnpm-lock.yaml",
          vulnerabilities: [{ id: "SNYK-FIXTURE", severity: "high", name: "dep", version: "1.0.0" }],
        },
      ]),
      exitCode: 1,
    };
    f.output.graph.stdout = dependencyGraph("pnpm", "a/package.json");
    const result = await f.scan({ which: () => null });
    expect(result).toMatchObject({ partial: true, failedProjects: 1, counts: { high: 1 } });
    expect(result.dependencyProjects).toMatchObject([
      {
        targetFile: "bun.lock",
        status: "skipped",
        graphs: [],
        reason: "Bun not found on PATH. Install Bun to scan bun.lock.",
      },
      { targetFile: "a/pnpm-lock.yaml", status: "scanned", graphs: [{ targetFile: "a/package.json" }] },
    ]);
    expect(await new SnykCache({ root: f.cacheRoot }).read(f.repoPath, SHA)).toEqual(result);
  });

  test("skipped Bun cannot swallow an independent npm shrinkwrap project's findings", async () => {
    const f = await dependencyFixture({
      "package.json": "{}",
      "bun.lock": "lock",
      "app/package.json": "{}",
      "app/npm-shrinkwrap.json": "{}",
    });
    f.output.findings.stdout = JSON.stringify([
      { displayTargetFile: "package.json", vulnerabilities: [] },
      {
        packageManager: "npm",
        displayTargetFile: "app/package.json",
        vulnerabilities: [{ id: "SNYK-FIXTURE", severity: "high", name: "dep", version: "1.0.0" }],
      },
    ]);
    f.output.graph.stdout = dependencyGraph("npm", "app/npm-shrinkwrap.json");
    const result = await f.scan({ which: () => null });
    expect(result).toMatchObject({ partial: true, failedProjects: 1, counts: { high: 1 } });
    expect(result.findings[0].targetFile).toBe("app/package.json");
    expect(result.dependencyProjects).toMatchObject([
      { targetFile: "bun.lock", status: "skipped" },
      { targetFile: "app/npm-shrinkwrap.json", packageManager: "npm", status: "scanned" },
    ]);
  });

  test("a broken nested manifest does not discard findings or graphs from a valid project", async () => {
    const f = await dependencyFixture({
      "package.json": "{}",
      "bun.lock": "lock",
      "broken/package.json": "invalid JSON",
      "broken/yarn.lock": "# yarn lockfile v1\n",
    });
    f.output.findings = {
      stdout: JSON.stringify([
        { displayTargetFile: "yarn.lock", vulnerabilities: [] },
        { displayTargetFile: "broken/yarn.lock", error: "Fixture project failed" },
      ]),
      exitCode: 2,
    };
    const result = await f.scan({ which: () => process.execPath });
    expect(result).toMatchObject({ partial: true, failedProjects: 1 });
    expect(result.dependencyProjects).toMatchObject([
      { targetFile: "bun.lock", status: "scanned", graphs: [{ targetFile: "yarn.lock" }] },
      { targetFile: "broken/yarn.lock", status: "failed", graphs: [] },
    ]);
    expect(result.dependencyProjects[1].reason).toContain("readable regular files without symlinks");
    expect(await new SnykCache({ root: f.cacheRoot }).read(f.repoPath, SHA)).toEqual(result);
  });

  test("Bun conversion failure and lockfile mutation fail cleanly without caching", async () => {
    const f1 = await dependencyFixture({ "package.json": "{}", "bun.lock": "lock" });
    f1.output.bun.exitCode = 1;
    await expect(f1.scan({ which: () => process.execPath })).rejects.toThrow("Bun lockfile conversion failed.");
    expect(await new SnykCache({ root: f1.cacheRoot }).read(f1.repoPath, SHA)).toBeNull();

    const f2 = await dependencyFixture({ "package.json": "{}", "bun.lock": "lock" });
    const runner: SnykCommandRunner = async (command, options) => {
      const out = await f2.runner(command, options);
      if (command[0] === "bun") await writeFile(join(options.cwd, "bun.lock"), "changed");
      return out;
    };
    await expect(f2.scan({ runCommand: runner, which: () => process.execPath })).rejects.toThrow(
      "Bun conversion changed bun.lock.",
    );
  });

  test.each([
    ["unexpected graph format", 0, "unexpected graph format", 0, "Unsupported Snyk CLI output."],
    [
      "graph exit 2",
      2,
      dependencyGraph(),
      1,
      "Snyk dependency graph scan was incomplete. Returned graphs are partial results.",
    ],
    [
      "missing graph",
      0,
      dependencyGraph("pnpm", "package.json"),
      0,
      "Snyk returned no dependency graph for this project.",
    ],
  ])(
    "graph failure (%s) keeps valid findings and records failed dependency coverage",
    async (_l, exitCode, stdout, graphCount, reason) => {
      const f = await dependencyFixture({ "package.json": "{}", "yarn.lock": "# yarn lockfile v1\n" });
      f.output.graph = { stdout, exitCode };
      const result = await f.scan();
      expect(result.partial).toBeUndefined();
      expect(result.dependencyProjects[0]).toMatchObject({ status: "failed", reason });
      expect(result.dependencyProjects[0].graphs).toHaveLength(graphCount);
      expect(await new SnykCache({ root: f.cacheRoot }).read(f.repoPath, SHA)).toEqual(result);
    },
  );

  test("projects Snyk reports only on graph-run stderr make the scan partial and are named", async () => {
    const f = await dependencyFixture({ "package.json": "{}", "yarn.lock": "# yarn lockfile v1\n" });
    const runner: SnykCommandRunner = async (command, options) => {
      const out = await f.runner(command, options);
      if (!command.includes("--print-graph")) return out;
      const manifest = join(await realpath(options.cwd), "vendor", "lib", "package.json");
      return {
        ...out,
        stderr: `${manifest}:\n  Missing node_modules folder: we can't test without dependencies.\nPlease run 'npm install' first.\n✗ 1/2 potential projects failed to get dependencies.\n`,
      };
    };
    const result = await f.scan({ runCommand: runner });
    expect(result).toMatchObject({
      partial: true,
      failedProjects: 1,
      failedTargets: ["vendor/lib/package.json"],
      failureReasons: {
        "vendor/lib/package.json":
          "Missing node_modules folder. Snyk needs a lockfile for this project, since scans run on a clean checkout.",
      },
    });
    expect(result.dependencyProjects[0]).toMatchObject({ status: "scanned", reason: null });
    expect(await new SnykCache({ root: f.cacheRoot }).read(f.repoPath, SHA)).toEqual(result);
  });

  test("a project without a graph shows the reason Snyk printed for its manifest", async () => {
    const f = await dependencyFixture({ "package.json": "{}", "yarn.lock": "# yarn lockfile v1\n" });
    f.output.graph.stdout = dependencyGraph("pnpm", "package.json");
    const runner: SnykCommandRunner = async (command, options) => {
      const out = await f.runner(command, options);
      if (!command.includes("--print-graph")) return out;
      const manifest = join(await realpath(options.cwd), "package.json");
      return {
        ...out,
        stderr: `${manifest}:\n  yarn.lock is out of sync with package.json.\n✗ 1/1 potential projects failed to get dependencies.\n`,
      };
    };
    const result = await f.scan({ runCommand: runner });
    expect(result.dependencyProjects[0]).toMatchObject({
      status: "failed",
      reason: "yarn.lock is out of sync with package.json.",
    });
    expect(result.failureReasons).toEqual({ "package.json": "yarn.lock is out of sync with package.json." });
  });

  test("graph-run failures add to findings failures without counting them twice", async () => {
    const f = await dependencyFixture({ "package.json": "{}", "yarn.lock": "# yarn lockfile v1\n" });
    f.output.findings = {
      stdout: JSON.stringify([
        { error: "Could not resolve dependencies." },
        { packageManager: "yarn", displayTargetFile: "yarn.lock", vulnerabilities: [] },
      ]),
      exitCode: 2,
    };
    f.output.graph.stderr = "✗ 2/3 potential projects failed to get dependencies.\n";
    const result = await f.scan();
    expect(result).toMatchObject({ partial: true, failedProjects: 2 });
    expect(result.failedTargets).toBeUndefined();
  });

  test.each([
    ["Bun conversion", { "package.json": "{}", "bun.lock": "lock" }, (cmd: string[]) => cmd[0] === "bun", true],
    [
      "graph scanning",
      { "package.json": "{}", "yarn.lock": "# yarn lockfile v1\n" },
      (cmd: string[]) => cmd.includes("--print-graph"),
      false,
    ],
  ])("cancellation during %s prevents cache writes and removes the worktree", async (_l, files, trigger, noSnyk) => {
    const f = await dependencyFixture(files);
    const controller = new AbortController();
    const runner: SnykCommandRunner = async (command, options) => {
      const out = await f.runner(command, options);
      if (trigger(command)) controller.abort();
      return out;
    };
    await expect(
      f.scan({ runCommand: runner, which: () => process.execPath }, { signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
    if (noSnyk) expect(f.calls.some(c => c.command[0] === "snyk")).toBe(false);
    expect(await new SnykCache({ root: f.cacheRoot }).read(f.repoPath, SHA)).toBeNull();
    await expect(stat(f.worktreePath())).rejects.toMatchObject({ code: "ENOENT" });
  });

  test("passes shell metacharacters literally and resolves Yarn-global Snyk without cmd.exe", async () => {
    const testRoot = await root();
    const env = await fakeSnyk(
      join(testRoot, "bin & space %PATH%"),
      "console.log(JSON.stringify(process.argv.slice(2)));process.exit(3);",
      true,
    );
    const args = ["test", "space value", "a&b", "%PATH%", "$(echo injected)", 'a"quote', "a'b", "end\\"];
    const r1 = await runSnykCommand(["snyk", ...args], { cwd: testRoot, env });
    expect(JSON.parse(r1.stdout)).toEqual(args);
    expect(r1.exitCode).toBe(3);

    const bin = join(testRoot, "Yarn", "bin");
    const env2 = await fakeSnyk(bin, "console.log(JSON.stringify(process.argv.slice(2)));process.exit(1);");
    const globalPackage = join(bin, "..", "Data", "global", "node_modules", "snyk");
    await mkdir(dirname(globalPackage), { recursive: true });
    await rename(join(bin, "node_modules", "snyk"), globalPackage);
    env2.FAKE_SNYK_ENTRY = join(globalPackage, "cli.js");
    const r2 = await runSnykCommand(["snyk", "test", "space & literal", "%PATH%"], { cwd: testRoot, env: env2 });
    expect(r2.exitCode).toBe(1);
    expect(JSON.parse(r2.stdout)).toEqual(["test", "space & literal", "%PATH%"]);
  });

  test("missing Snyk CLI reports an actionable error and pre-abort never starts Snyk", async () => {
    const testRoot = await root();
    await expect(
      runSnykCommand(["snyk", "test"], { cwd: testRoot, env: { ...process.env, PATH: "" } }),
    ).rejects.toThrow("Snyk CLI not found on PATH. Install Snyk CLI to scan.");
    const capture = join(testRoot, "started");
    const env = await fakeSnyk(
      join(testRoot, "bin"),
      `require("node:fs").writeFileSync(${JSON.stringify(capture)}, "started");`,
    );
    const controller = new AbortController();
    controller.abort();
    await expect(
      runSnykCommand(["snyk", "test"], { cwd: testRoot, env, signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
    await expect(readFile(capture)).rejects.toMatchObject({ code: "ENOENT" });
  });

  test("cleans the worktree after a command startup error or active abort", async () => {
    const testRoot = await root();
    let worktreePath = "";
    let removed = false;
    const runner: SnykCommandRunner = async (command, options) => {
      if (command[1] === "rev-parse") return { stdout: SHA, exitCode: 0 };
      if (command[0] === "snyk") return runSnykCommand([join(testRoot, "missing-executable")], options);
      if (command[2] === "add") {
        worktreePath = command[4] ?? "";
        await mkdir(worktreePath);
      } else if (command[2] === "remove") removed = true;
      return { stdout: "", exitCode: 0 };
    };
    await expect(
      scanSnykCommit({ repoPath: testRoot, sha: SHA }, { cacheRoot: join(testRoot, "cache"), runCommand: runner }),
    ).rejects.toThrow();
    expect(removed).toBe(true);
    await expect(readFile(worktreePath)).rejects.toMatchObject({ code: "ENOENT" });

    const controller = new AbortController();
    const commands: string[][] = [];
    const abortRunner: SnykCommandRunner = async command => {
      commands.push(command);
      if (command[1] === "rev-parse") return { stdout: SHA, exitCode: 0 };
      if (command[0] === "snyk") controller.abort();
      return { stdout: "{}", exitCode: 0 };
    };
    await expect(
      scanSnykCommit(
        { repoPath: "/repo", sha: SHA, signal: controller.signal },
        { cacheRoot: await root(), runCommand: abortRunner },
      ),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(commands.some(c => c.slice(0, 4).join(" ") === "git worktree remove --force")).toBe(true);
  });

  test("awaits cancellation of a Bun parent and descendant before worktree removal", async () => {
    const testRoot = await root();
    const ready = join(testRoot, "ready");
    const heartbeat = join(testRoot, "heartbeat");
    const descendantPath = join(testRoot, "descendant.js");
    await writeFile(
      descendantPath,
      `const { writeFileSync, renameSync, existsSync } = require("node:fs");
process.on("SIGTERM", () => {});
const publish = (path, text) => { writeFileSync(path + ".tmp", text); renameSync(path + ".tmp", path); };
publish(process.env.FAKE_READY, JSON.stringify({ pid: process.pid, parentPid: process.ppid }));
setInterval(() => publish(process.env.FAKE_HEARTBEAT, String(Date.now()) + ":" + existsSync(process.cwd())), 10);`,
    );
    const env = await fakeSnyk(
      join(testRoot, "bin"),
      `Bun.spawn([process.env.FAKE_SNYK_BUN, ${JSON.stringify(descendantPath)}], { stdout: "ignore", stderr: "ignore" }); setInterval(() => {}, 1000);`,
    );
    env.FAKE_READY = ready;
    env.FAKE_HEARTBEAT = heartbeat;
    const controller = new AbortController();
    let parentPid: number | undefined;
    let descendantPid: number | undefined;
    let worktreePath = "";
    let cleanupHeartbeat: { before: string; after: string } | undefined;
    let finished = false;
    const runner: SnykCommandRunner = async (command, options) => {
      if (command[1] === "rev-parse") return { stdout: SHA, exitCode: 0 };
      if (command[1] === "worktree" && command[2] === "add") {
        worktreePath = command[4] ?? "";
        await mkdir(worktreePath);
        return { stdout: "", exitCode: 0 };
      }
      if (command[1] === "ls-files") return { stdout: "", exitCode: 0 };
      if (command[0] === "snyk") return runSnykCommand(command, { ...options, env });
      const before = await readFile(heartbeat, "utf8");
      await pause(100);
      cleanupHeartbeat = { before, after: await readFile(heartbeat, "utf8") };
      return { stdout: "", exitCode: 0 };
    };
    const scan = scanSnykCommit(
      { repoPath: testRoot, sha: SHA, signal: controller.signal },
      { cacheRoot: join(testRoot, "cache"), runCommand: runner },
    );
    const outcome = scan.then(
      () => null,
      error => error,
    );
    try {
      const pids = JSON.parse(await waitForFile(ready));
      descendantPid = pids.pid;
      parentPid = pids.parentPid;
      await waitForFile(heartbeat);
      controller.abort();
      expect(await outcome).toMatchObject({ name: "AbortError" });
      expect(cleanupHeartbeat?.after).toBe(cleanupHeartbeat?.before);
      expect(cleanupHeartbeat?.before.endsWith(":true")).toBe(true);
      if (!parentPid) throw new Error("Fixture did not report its parent PID.");
      const stoppedParentPid = parentPid;
      expect(() => process.kill(stoppedParentPid, 0)).toThrow();
      await expect(readFile(worktreePath)).rejects.toMatchObject({ code: "ENOENT" });
      finished = true;
    } finally {
      controller.abort();
      await scan.catch(() => {});
      if (!finished && parentPid) await killSnykProcessGroup(parentPid, "SIGKILL");
      if (!finished && descendantPid)
        try {
          process.kill(descendantPid, "SIGKILL");
        } catch {}
    }
  }, 45_000);

  test("removes only scan worktrees whose codepulse process is gone", async () => {
    const testRoot = await root();
    const repoPath = join(testRoot, "repo");
    await mkdir(repoPath);
    await runLocal(["git", "init"], repoPath);
    await runLocal(
      ["git", "-c", "user.name=T", "-c", "user.email=t@example.test", "commit", "--allow-empty", "-m", "i"],
      repoPath,
    );
    const exited = Bun.spawn(["git", "--version"], { stdout: "ignore" });
    await exited.exited;
    const orphan = join(testRoot, `codepulse-snyk-${exited.pid}-old`, "worktree");
    const live = join(testRoot, `codepulse-snyk-${process.ppid}-now`, "worktree");
    const user = join(testRoot, "user-worktree");
    for (const p of [orphan, live, user]) await runLocal(["git", "worktree", "add", "--detach", p], repoPath);
    await removeOrphanedScanWorktrees(repoPath);
    const listed = await runLocal(["git", "worktree", "list", "--porcelain"], repoPath);
    expect(listed).not.toContain(`codepulse-snyk-${exited.pid}-old`);
    expect(listed).toContain(`codepulse-snyk-${process.ppid}-now`);
    expect(listed).toContain("user-worktree");
    await expect(stat(dirname(orphan))).rejects.toMatchObject({ code: "ENOENT" });
    expect((await stat(live)).isDirectory()).toBe(true);
  });
});

test("direct dependency scopes come from package.json, falling back to Snyk's flags", async () => {
  const dir = await root();
  const graph = (packageManager: string): SnykDependencyGraph => ({
    targetFile: "web/package.json",
    packageManager,
    rootNodeId: "root",
    packages: ["app", "core", "tooling", "peer", "unlisted"].map(name => ({ id: name, name, version: "1.0.0" })),
    nodes: [
      {
        nodeId: "root",
        pkgId: "app",
        deps: ["core", "tooling", "peer", "unlisted"],
        scope: "unknown",
        referenceNodeId: null,
      },
      { nodeId: "core", pkgId: "core", deps: ["deep"], scope: "dev", referenceNodeId: null },
      { nodeId: "tooling", pkgId: "tooling", deps: [], scope: "prod", referenceNodeId: null },
      { nodeId: "peer", pkgId: "peer", deps: [], scope: "dev", referenceNodeId: null },
      { nodeId: "unlisted", pkgId: "unlisted", deps: [], scope: "dev", referenceNodeId: null },
      { nodeId: "deep", pkgId: "core", deps: [], scope: "dev", referenceNodeId: null },
    ],
  });
  const scopes = (input: SnykDependencyGraph) => input.nodes.map(n => n.scope);
  const missing = graph("pnpm");
  await applyManifestScopes(missing, dir);
  expect(scopes(missing)).toEqual(scopes(graph("pnpm")));
  await mkdir(join(dir, "web"));
  await writeFile(
    join(dir, "web/package.json"),
    JSON.stringify({
      dependencies: { core: "1" },
      devDependencies: { core: "1", tooling: "1" },
      peerDependencies: { peer: "1" },
    }),
  );
  const fixed = graph("pnpm");
  await applyManifestScopes(fixed, dir);
  expect(scopes(fixed)).toEqual(["unknown", "prod", "dev", "prod", "dev", "dev"]);
  const maven = graph("maven");
  await applyManifestScopes(maven, dir);
  expect(scopes(maven)).toEqual(scopes(graph("maven")));
  await writeFile(join(dir, "web/package.json"), "{ invalid");
  const invalid = graph("yarn");
  await applyManifestScopes(invalid, dir);
  expect(scopes(invalid)).toEqual(scopes(graph("yarn")));
});

test.each([
  ['{"ok":false,"error":"Authentication failed. Please check the API token on https://snyk.io"}', true],
  ["`snyk` requires an authenticated account. Please run `snyk auth` and try again.", true],
  ['{"error":"Unauthorized","code":401}', true],
  ["Error: SNYK-0005 Authentication error", true],
  ["Could not detect supported target files in /repo", false],
  ['{"ok":false,"error":"Failed to get dependencies: 401 packages"}', false],
])("isSnykAuthFailure(%s) → %p", (input, expected) => expect(isSnykAuthFailure(input)).toBe(expected));

describe("parseSnykProjectFailures", () => {
  test("counts Snyk's summary and names manifests below either worktree spelling", () => {
    const stderr = [
      "/private/var/scan/worktree/vendor/lib/package.json:",
      "  Missing node_modules folder: we can't test without dependencies.",
      "/var/scan/worktree/tools/pom.xml:",
      "  Could not resolve dependencies.",
      "/elsewhere/package.json:",
      "✗ 3/6 potential projects failed to get dependencies.",
    ].join("\n");
    expect(parseSnykProjectFailures(stderr, ["/var/scan/worktree", "/private/var/scan/worktree"])).toEqual({
      count: 3,
      targets: ["tools/pom.xml", "vendor/lib/package.json"],
      reasons: {
        "tools/pom.xml": "Could not resolve dependencies.",
        "vendor/lib/package.json":
          "Missing node_modules folder. Snyk needs a lockfile for this project, since scans run on a clean checkout.",
      },
    });
  });

  test("keeps Snyk's reason lines until the next path, blank line or summary, without worktree paths", () => {
    const stderr = [
      "✗ 2/4 potential projects failed to get dependencies.",
      "",
      "/repo/services/api/pom.xml:",
      "  Command failed: mvn dependency:tree in /repo/services/api",
      "  [ERROR] Non-resolvable parent POM for com.example:api:1.0",
      "",
      "Testing /repo...",
      "/repo/web/package.json:",
      "  Failed to parse package-lock.json. Run with `-d` for debug output.",
    ].join("\n");
    expect(parseSnykProjectFailures(stderr, ["/repo"]).reasons).toEqual({
      "services/api/pom.xml":
        "Command failed: mvn dependency:tree in services/api [ERROR] Non-resolvable parent POM for com.example:api:1.0",
      "web/package.json": "Failed to parse package-lock.json.",
    });
  });

  test("ignores stderr without Snyk's failure summary", () => {
    const none = { count: 0, targets: [], reasons: {} };
    expect(parseSnykProjectFailures("/repo/package.json:\n  warning\n", ["/repo"])).toEqual(none);
    expect(parseSnykProjectFailures("", ["/repo"])).toEqual(none);
  });
});
