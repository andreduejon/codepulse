import { afterEach, expect, mock, test } from "bun:test";
import { mkdir, mkdtemp, readFile, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { closeProviderCaches } from "../adapters/cache/sha-sqlite-cache";
import { snykAdapters } from "../adapters/snyk/adapters";
import { storageRoot } from "../adapters/system/storage-path";
import type { GraphRow } from "../core/git/types";
import { createSnykService, type SnykServicePorts } from "../core/snyk/service";
import { builtInProviders } from "../providers";
import { fakeSnyk } from "../testing/fake-snyk";
import { removeFolder } from "../testing/remove-folder";
import { fixedTokens } from "../testing/tokens";
import { eventually } from "../testing/wait";
import { SCAN_PROVIDERS } from "./scan";

const SRC = join(import.meta.dir, "..");
const roots: string[] = [];

afterEach(async () => {
  for (const root of roots)
    closeProviderCaches(storageRoot("cache", process.platform, join(root, "home"), envOf(root)));
  await Promise.all(roots.splice(0).map(path => removeFolder(path)));
});

const envOf = (root: string) => {
  const home = join(root, "home");
  return {
    HOME: home,
    USERPROFILE: home,
    APPDATA: join(home, "AppData", "Roaming"),
    LOCALAPPDATA: join(home, "AppData", "Local"),
  };
};

async function git(args: string[], cwd: string): Promise<string> {
  const child = Bun.spawn(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
    child.exited,
  ]);
  if (exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${stderr.trim()}`);
  return stdout.trim();
}

/** A command that prints this token, run without a shell: Bun itself. */
const bunCommand = (script: string) => `"${process.execPath}" -e "${script}"`;

/**
 * A repository whose `main` has a vulnerable dependency and `develop` none (as the fake Snyk reads its marker), its
 * settings in a home of its own, and the fake Snyk first on PATH. Each Snyk run is logged with the token it got.
 */
async function fixture(snyk: Record<string, unknown>) {
  const root = await mkdtemp(join(tmpdir(), "codepulse-scan-command-"));
  roots.push(root);
  const repo = join(root, "repo");
  await mkdir(repo);
  await git(["-c", "init.defaultBranch=main", "init"], repo);
  await git(["config", "user.name", "Scan Test"], repo);
  await git(["config", "user.email", "scan@example.test"], repo);
  await writeFile(join(repo, "marker.txt"), "vulnerable\n");
  await git(["add", "marker.txt"], repo);
  await git(["commit", "-m", "vulnerable"], repo);
  await git(["checkout", "-b", "develop"], repo);
  await writeFile(join(repo, "marker.txt"), "safe\n");
  await git(["commit", "-am", "safe"], repo);
  await git(["checkout", "main"], repo);
  const repoPath = await realpath(repo);
  const shas = { main: await git(["rev-parse", "main"], repo), develop: await git(["rev-parse", "develop"], repo) };

  const env = envOf(root);
  const configPath = join(storageRoot("config", process.platform, env.HOME, env), "config.json");
  await mkdir(join(configPath, ".."), { recursive: true });
  const settings = JSON.stringify({ repos: { [repoPath]: { providers: { snyk: snyk } } } }, null, 2);
  await writeFile(configPath, settings);
  const log = join(root, "snyk.log");
  const fake = await fakeSnyk(
    join(root, "bin"),
    `const { appendFileSync, readFileSync } = require("node:fs");
const marker = readFileSync("marker.txt", "utf8").trim();
appendFileSync(process.env.FAKE_SNYK_LOG, [marker, process.env.SNYK_TOKEN, String(process.env.GITHUB_TOKEN)].join(" ") + "\\n");
if (marker === "vulnerable") {
  console.log(JSON.stringify({ vulnerabilities: [
    { id: "SNYK-1", severity: "high", packageName: "dep", version: "1.0.0" },
    { id: "SNYK-2", severity: "medium", packageName: "dep", version: "1.0.0" },
  ] }));
  process.exit(1);
}
console.log(JSON.stringify({ vulnerabilities: [] }));
`,
  );
  const runEnv = {
    ...fake,
    ...env,
    FAKE_SNYK_LOG: log,
    GITHUB_TOKEN: "github-token-value",
    SCAN_TOKEN: "scan-token",
  };
  /** `codepulse scan --snyk` with these arguments, and `run`: on the repository. */
  const exec = async (...args: string[]) => {
    const child = Bun.spawn([process.execPath, join(SRC, "index.tsx"), "scan", "--snyk", ...args], {
      cwd: join(SRC, ".."),
      env: runEnv,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, stderr, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ]);
    return { lines: stdout.trimEnd().split(/\r?\n/), stderr, code };
  };
  const run = (...args: string[]) => exec(repo, ...args);
  const snykRuns = async () => (await readFile(log, "utf8").catch(() => "")).trim().split("\n").filter(Boolean);
  return {
    root,
    repoPath,
    shas,
    exec,
    run,
    snykRuns,
    settings,
    configPath,
    cacheRoot: storageRoot("cache", process.platform, env.HOME, env),
  };
}

test("scans each set branch's tip once into the app's cache: a line each, 1 with findings, nothing new the second time", async () => {
  const f = await fixture({
    enabled: true,
    autoScanBranches: ["main", "develop"],
    tokenFrom: "command",
    tokenCommand: bunCommand("console.log('scan-token')"),
  });
  const short = (sha: string) => sha.slice(0, 7);
  const expected = [`main     ${short(f.shas.main)}  1 high, 1 medium`, `develop  ${short(f.shas.develop)}  clean`];

  const first = await f.run();
  expect(first.stderr).toBe("");
  expect(first.lines).toEqual(expected);
  expect(first.code).toBe(1);
  // The command's token reached Snyk, and another provider's variable didn't.
  expect(await f.snykRuns()).toEqual(["vulnerable scan-token undefined", "safe scan-token undefined"]);

  const second = await f.run();
  expect(second.lines).toEqual(expected);
  expect(second.code).toBe(1);
  expect(await f.snykRuns()).toHaveLength(2);

  // It reads the settings and writes none.
  expect(await readFile(f.configPath, "utf8")).toBe(f.settings);

  const withBranches = async (...autoScanBranches: string[]) => {
    const snyk = { enabled: true, autoScanBranches };
    await writeFile(f.configPath, JSON.stringify({ repos: { [f.repoPath]: { providers: { snyk } } } }));
    return f.run();
  };
  const missing = await withBranches("develop", "gone");
  expect(missing.lines).toEqual([`develop  ${short(f.shas.develop)}  clean`, "gone              no such branch"]);
  expect(missing.code).toBe(2);
  expect((await withBranches("develop")).code).toBe(0);

  // The app's Snyk service, on the same cache, shows both tips without scanning.
  const adapters = snykAdapters(f.cacheRoot);
  const scan = mock(async () => {
    throw new Error("the app scanned");
  });
  const service = createSnykService({
    app: {
      repoPath: () => f.repoPath,
      graphRows: () => [] as GraphRow[],
      badges: () => new Map(),
      status: () => ({ kind: "idle" }),
      setStatus: () => {},
      setBadges: () => {},
      noteSuccess: () => {},
      suspended: () => false,
      view: () => "snyk",
    },
    config: () => ({
      enabled: true,
      tokenEnvVar: "SNYK_TOKEN",
      autoScanBranches: ["main", "develop"],
      scanLatestTag: false,
      maxCachedScans: 200,
      staleAfterDays: 7,
      rescanStale: true,
    }),
    token: fixedTokens(),
    scan: scan as unknown as SnykServicePorts["scan"],
    scanWorkingTree: adapters.scanWorkingTree,
    workingTreeFingerprint: adapters.workingTreeFingerprint,
    readSummaries: adapters.storedScans,
    readCache: adapters.readCache,
    latestTag: adapters.latestTag,
    onResultsChange: () => {},
    onScanningChange: () => {},
    onWorkChange: () => {},
    onBackgroundError: () => {},
  });
  service.autoScanTips(f.repoPath, [
    { name: "main", isRemote: false, lastCommitHash: f.shas.main },
    { name: "develop", isRemote: false, lastCommitHash: f.shas.develop },
  ]);
  await eventually(() => {
    expect(service.getCommitData(f.shas.main)?.counts).toEqual({ critical: 0, high: 1, medium: 1, low: 0 });
    expect(service.getCommitData(f.shas.develop)?.counts.high).toBe(0);
  });
  expect(scan).not.toHaveBeenCalled();
  service.dispose();
});

test("--all scans every repository with Snyk on, each under its path; several paths do the same for those named", async () => {
  const on = { enabled: true, autoScanBranches: ["main"], tokenEnvVar: "SCAN_TOKEN" };
  const f = await fixture({ ...on, autoScanBranches: ["develop"] });
  const other = join(await realpath(f.root), "other");
  await git(["clone", "-q", f.repoPath, other], f.root);
  const gone = join(f.root, "gone");
  const providers = (snyk: Record<string, unknown>) => ({ providers: { snyk } });
  await writeFile(
    f.configPath,
    JSON.stringify({
      repos: {
        [f.repoPath]: providers({ ...on, autoScanBranches: ["develop"] }),
        [other]: providers(on),
        [join(f.root, "off")]: providers({ ...on, enabled: false }),
        [join(f.root, "no-branches")]: providers({ ...on, autoScanBranches: [] }),
      },
    }),
  );
  const develop = `develop  ${f.shas.develop.slice(0, 7)}  clean`;
  const main = `main  ${f.shas.main.slice(0, 7)}  1 high, 1 medium`;
  const all = await f.exec("--all");
  expect(all.stderr).toBe("");
  expect(all.lines).toEqual([f.repoPath, develop, "", other, main]);
  expect(all.code).toBe(1);
  expect(await f.snykRuns()).toHaveLength(2);

  // A folder that is gone fails, and the ones after it are scanned (here: read from the cache).
  const named = await f.exec(gone, other, f.repoPath);
  expect(named.lines).toEqual([gone, `${gone} isn't a Git repository.`, "", other, main, "", f.repoPath, develop]);
  expect(named.code).toBe(2);
  expect(await f.snykRuns()).toHaveLength(2);

  await writeFile(f.configPath, JSON.stringify({ repos: { [other]: providers({ ...on, enabled: false }) } }));
  const none = await f.exec("--all");
  expect(none.stderr).toContain("No repository to scan.");
  expect(none.code).toBe(2);
});

test("a branch that is behind is scanned as the server has it after --fetch, and Latest tag adds its newest tag", async () => {
  const snyk = { enabled: true, autoScanBranches: ["main"], tokenEnvVar: "SCAN_TOKEN", scanLatestTag: true };
  const f = await fixture(snyk);
  const clone = join(await realpath(f.root), "clone");
  await git(["clone", "-q", f.repoPath, clone], f.root);
  await writeFile(f.configPath, JSON.stringify({ repos: { [clone]: { providers: { snyk } } } }));
  // Released as v1.0.0 with the vulnerable dependency, and fixed on main since.
  await git(["tag", "-a", "v1.0.0", "-m", "Release v1.0.0"], f.repoPath);
  const released = `${f.shas.main.slice(0, 7)}  1 high, 1 medium`;
  const before = await f.exec(clone, "--fetch");
  expect(before.lines).toEqual([`main, v1.0.0  ${released}`]);
  expect(before.code).toBe(1);

  await writeFile(join(f.repoPath, "marker.txt"), "safe\n");
  await git(["commit", "-am", "fixed"], f.repoPath);
  const fixed = await git(["rev-parse", "main"], f.repoPath);
  const after = await f.exec(clone, "--fetch");
  expect(after.lines).toEqual([`origin/main  ${fixed.slice(0, 7)}  clean`, `v1.0.0       ${released}`]);
  expect(after.code).toBe(1);
  // The release was scanned as main's tip: only the new commit costs a test.
  expect(await f.snykRuns()).toEqual(["vulnerable scan-token undefined", "safe scan-token undefined"]);
});

test("a token command that would ask for input fails at once instead of waiting, and no scan runs", async () => {
  const f = await fixture({
    enabled: true,
    autoScanBranches: ["main"],
    tokenFrom: "command",
    tokenCommand: bunCommand("const answer = prompt('Password:'); if (!answer) process.exit(1); console.log(answer)"),
  });
  const started = performance.now();
  const result = await f.run();
  // The command runs out of time after 10 s: it must not get there.
  expect(performance.now() - started).toBeLessThan(8000);
  expect(result.lines).toHaveLength(1);
  expect(result.lines[0]).toContain("scan failed: Snyk unavailable. No token from");
  expect(result.code).toBe(2);
  expect(await f.snykRuns()).toEqual([]);
});

test("Snyk turned off says so and exits 2", async () => {
  const f = await fixture({ enabled: false, autoScanBranches: ["main"] });
  const result = await f.run();
  expect(result.lines).toEqual(["Snyk is turned off for this repository. Turn it on in Menu → Providers."]);
  expect(result.code).toBe(2);
});

test("the command loads no OpenTUI and no Solid: of the front end, only the keys its help lists", async () => {
  const built = await Bun.build({ entrypoints: [join(SRC, "cli", "scan.ts")], target: "bun", metafile: true });
  const inputs = Object.keys(built.metafile?.inputs ?? {}).map(path => relative(SRC, join(SRC, "..", path)));
  expect(inputs.length).toBeGreaterThan(10);
  expect(inputs.filter(path => /node_modules|opentui|solid/.test(path))).toEqual([]);
  expect(inputs.filter(path => path.startsWith(`tui${path.includes("\\") ? "\\" : "/"}`))).toEqual([
    join("tui", "keybinds.ts"),
  ]);
});

test("the scan reads every built-in provider's settings, for the token variables its tools run without", () => {
  expect(SCAN_PROVIDERS).toEqual(builtInProviders.map(plugin => plugin.definition));
});
