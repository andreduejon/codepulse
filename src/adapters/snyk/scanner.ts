import { lstat, mkdtemp, readFile, realpath } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, posix, relative } from "node:path";
import { addDebugEvent, redactDebugValue } from "../../core/debug-events";
import { UNCOMMITTED_HASH } from "../../core/git/types";
import { monotonicNow } from "../../core/monotonic";
import { ProviderAuthError, ProviderError } from "../../core/provider-failure";
import { SNYK_BANNER } from "../../core/snyk/banner";
import { normalizeSnykTargetFile, parseSnykDepGraphs } from "../../core/snyk/dep-graph";
import { snykFailureReason } from "../../core/snyk/failure-reason";
import { applyMavenManaged, mavenManagedVersions, type PomSource } from "../../core/snyk/maven-managed";
import { markRemovableManaged } from "../../core/snyk/maven-removable";
import { applyOverrideRules, markRemovableOverrides } from "../../core/snyk/overrides";
import { parseSnykOutput } from "../../core/snyk/parser";
import type { RegistryLookup } from "../../core/snyk/registry-lookup";
import { shouldReplaceSnykResult } from "../../core/snyk/results";
import type {
  SnykCacheLimit,
  SnykDependencyGraph,
  SnykDependencyProjectResult,
  SnykScanOptions,
  SnykScanResult,
} from "../../core/snyk/types";
import { type ProviderCacheRegistry, repositoryIdentity } from "../cache/sha-sqlite-cache";
import { NODE_TOOLS, nodeToolCommand } from "../system/launch";
import { removeFolder } from "../system/remove-folder";
import { SnykCache } from "./cache";
import { PomIndex } from "./maven-managed";
import { LocalRepositoryPoms, mavenLocalRepository } from "./maven-removable";
import { manifestRanges, projectOverrideRules } from "./overrides";
import { discoverSnykDependencyProjects, type SnykDependencyProjectInput } from "./projects";
import { createRegistryLookup, RegistryCache } from "./registry";
import { bunSemver } from "./semver";
import { snapshotWorkingTree } from "./working-tree";

export interface SnykCommandResult {
  stdout: string;
  stderr?: string;
  exitCode: number;
}

export type SnykCommandRunner = (
  command: string[],
  options: { cwd: string; signal?: AbortSignal; env?: Record<string, string | undefined> },
) => Promise<SnykCommandResult>;

export interface SnykScannerDependencies {
  runCommand?: SnykCommandRunner;
  which?: (command: string) => string | null;
  cacheRoot?: string;
  /** The registry that holds the cache's database: the process's unless a host gives its own. */
  registry?: ProviderCacheRegistry;
  now?: () => Date;
  /** The local Maven repository; otherwise found the way Maven finds it (see `mavenLocalRepository`). */
  mavenRepository?: string;
}

function abortError(): Error {
  const error = new Error("Snyk scan aborted.");
  error.name = "AbortError";
  return error;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
}

const SNYK_GROUP_KILL_GRACE_MS = 500;

export async function killSnykProcessGroup(pid: number | undefined, signal: NodeJS.Signals): Promise<void> {
  if (!pid || !Number.isSafeInteger(pid) || pid < 1) return;
  if (process.platform === "win32") {
    const child = Bun.spawn(["taskkill.exe", "/PID", String(pid), "/T", "/F"], {
      stdout: "ignore",
      stderr: "ignore",
    });
    if ((await child.exited) !== 0) {
      // shortcut: taskkill loses descendants after the leader exits; use Job Objects for full Windows ownership.
      try {
        process.kill(pid, 0);
      } catch {
        return;
      }
      throw new Error("Unable to stop Snyk process tree.");
    }
    return;
  }
  try {
    process.kill(-pid, signal);
  } catch {
    try {
      process.kill(pid, signal);
    } catch {}
  }
}

/** How long a killed process group may take to be gone before the scan goes on anyway. */
const SNYK_GROUP_GONE_MS = 1_000;

/**
 * Until no process of a group is left. A kill is sent, not waited for: a descendant can still run (and write into the
 * scan's worktree) a few milliseconds after its leader has exited.
 */
async function processGroupGone(pid: number | undefined): Promise<void> {
  if (!pid || process.platform === "win32") return;
  const deadline = performance.now() + SNYK_GROUP_GONE_MS;
  while (performance.now() < deadline) {
    try {
      process.kill(-pid, 0);
    } catch {
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

async function snykSpawnCommand(command: string[], options: Parameters<SnykCommandRunner>[1]): Promise<string[]> {
  if (process.platform === "win32" && command[0] === "bun") {
    const executable = Bun.which("bun.exe", { cwd: options.cwd, PATH: options.env?.PATH });
    if (!executable) throw new Error("Bun executable not found on PATH. Install Bun to scan bun.lock.");
    return [executable, ...command.slice(1)];
  }
  // The Snyk CLI, and pnpm or npm for the override hints: a `.cmd` shim through its Node, never through cmd.exe.
  if (process.platform !== "win32" || !NODE_TOOLS.has(command[0] ?? "")) return command;
  return nodeToolCommand(command, name => Bun.which(name, { cwd: options.cwd, PATH: options.env?.PATH }));
}

function outputError(stdout: string, stderr: string | undefined): string {
  const stderrMessage = stderr?.trim();
  if (stderrMessage) return redactDebugValue(stderrMessage);
  try {
    const parsed: unknown = JSON.parse(stdout);
    const entries = Array.isArray(parsed) ? parsed : [parsed];
    for (const entry of entries) {
      if (!entry || typeof entry !== "object") continue;
      const value = entry as Record<string, unknown>;
      for (const key of ["userMessage", "error", "message"]) {
        if (typeof value[key] === "string" && value[key].trim()) return redactDebugValue(value[key].trim());
      }
    }
  } catch {}
  return "";
}

/** Whether Snyk's output says it refused the token: its 401, or its words for it (SNYK-0005 asks for `snyk auth`). */
export const isSnykAuthFailure = (output: string): boolean =>
  /authentication failed|requires an authenticated account|\bSNYK-0005\b|"code"\s*:\s*401\b|\b401 unauthori[sz]ed/i.test(
    output,
  );

function throwScanFailure(
  stdout: string,
  stderr: string | undefined,
  exitCode: number,
  roots: readonly string[],
): never {
  const detail = outputError(stdout, stderr);
  if (detail) addDebugEvent({ source: "Snyk", message: detail, status: "error" });
  // A refused token (expired, or of another account): the service forgets a command's token, so a rescan asks anew.
  if (isSnykAuthFailure(`${stdout}\n${stderr ?? ""}`)) throw new ProviderAuthError(SNYK_BANNER.authFailed);
  // Same words as the Dependencies tab, with the supported managers, so the banner says what would work.
  if (exitCode === 3) throw new Error(SNYK_BANNER.noDependencyProject);
  // Every project failed: name them with Snyk's reasons, as a partial scan does.
  const failures = parseSnykProjectFailures(detail, roots);
  if (failures.targets.length > 0)
    throw new Error(
      [
        "Snyk could not resolve any project.",
        ...failures.targets.map(target => `${target}: ${failures.reasons[target] ?? "no reason given"}`),
      ].join("\n"),
    );
  throw new Error("Snyk scan failed.");
}

export const runSnykCommand: SnykCommandRunner = async (command, options) => {
  throwIfAborted(options.signal);
  if (process.platform === "win32") {
    const env = { ...(options.env ?? process.env) };
    const path = env.PATH ?? Object.entries(env).find(([key]) => key.toUpperCase() === "PATH")?.[1];
    for (const key of Object.keys(env)) {
      if (key.toUpperCase() === "PATH") delete env[key];
    }
    options = { ...options, env: { ...env, PATH: path } };
  }
  const started = monotonicNow();
  const source = command[0] === "git" ? "Git" : "Snyk";
  const message = command.map(redactDebugValue).join(" ");
  const isolateGroup = command[0] !== "git";
  const spawnCommand = await snykSpawnCommand(command, options);
  throwIfAborted(options.signal);
  const child = (() => {
    try {
      return Bun.spawn(spawnCommand, {
        cwd: options.cwd,
        env: options.env,
        stdout: "pipe",
        stderr: "pipe",
        detached: isolateGroup && process.platform !== "win32",
      });
    } catch (error) {
      if (command[0] === "snyk" && (error as NodeJS.ErrnoException).code === "ENOENT") {
        throw new ProviderError("Snyk CLI not found on PATH. Install Snyk CLI to scan.", "tool");
      }
      throw error;
    }
  })();
  let cleanup: Promise<void> | undefined;
  const stopChild = () => {
    cleanup ??= (async () => {
      if (process.platform === "win32") {
        await killSnykProcessGroup(child.pid, "SIGKILL");
      } else if (isolateGroup) {
        await killSnykProcessGroup(child.pid, "SIGTERM");
        await new Promise(resolve => setTimeout(resolve, SNYK_GROUP_KILL_GRACE_MS));
        // The leader may already have exited while descendants are still alive.
        await killSnykProcessGroup(child.pid, "SIGKILL");
      } else if (child.exitCode == null) {
        child.kill("SIGKILL");
      }
      await child.exited;
      // Its descendants too, before the worktree they run in is removed.
      if (isolateGroup) await processGroupGone(child.pid);
    })();
    return cleanup;
  };
  const onAbort = () => {
    void stopChild().catch(() => {});
  };
  options.signal?.addEventListener("abort", onAbort, { once: true });
  if (options.signal?.aborted) onAbort();
  try {
    let stdout: string;
    let stderr: string;
    try {
      [stdout, stderr] = await Promise.all([
        new Response(child.stdout).text(),
        new Response(child.stderr).text(),
        child.exited,
      ]);
    } catch (error) {
      if (options.signal?.aborted) throw abortError();
      throw error;
    }
    throwIfAborted(options.signal);
    const exitCode = child.exitCode ?? 1;
    // Snyk exits 1 when it finds vulnerabilities: a result. 2 and up is a failure.
    addDebugEvent({
      source,
      message,
      status: String(exitCode),
      failed: exitCode >= 2,
      durationMs: monotonicNow() - started,
    });
    if (exitCode > 1 && stderr.trim()) {
      addDebugEvent({ source, message: redactDebugValue(stderr.trim()), status: "error" });
    }
    return { stdout, stderr, exitCode };
  } catch (error) {
    void stopChild().catch(() => {});
    throw error;
  } finally {
    options.signal?.removeEventListener("abort", onAbort);
    if (child.exitCode == null || options.signal?.aborted) stopChild();
    await cleanup;
  }
};

async function resolveCommitSha(
  repoPath: string,
  revision: string,
  runCommand: SnykCommandRunner,
  signal?: AbortSignal,
): Promise<string> {
  if (!/^[0-9a-f]{7,64}$/i.test(revision)) throw new Error("Snyk scan requires a commit SHA.");
  const result = await runCommand(["git", "rev-parse", "--verify", `${revision}^{commit}`], { cwd: repoPath, signal });
  throwIfAborted(signal);
  const sha = result.stdout.trim().toLowerCase();
  if (result.exitCode !== 0 || !/^[0-9a-f]{40,64}$/.test(sha)) throw new Error("Unable to resolve commit SHA.");
  return sha;
}

const SCAN_ROOT_PREFIX = "codepulse-snyk-";
const SCAN_ROOT_PATTERN = /^codepulse-snyk-(\d+)-[^/\\]+$/;

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Remove scan worktrees left by codepulse processes that died before their cleanup ran
 * (killed, terminal closed). Only `worktree` folders inside `codepulse-snyk-<pid>-…` roots of dead PIDs are touched.
 */
export async function removeOrphanedScanWorktrees(
  repoPath: string,
  runCommand: SnykCommandRunner = runSnykCommand,
  signal?: AbortSignal,
): Promise<void> {
  try {
    const listed = await runCommand(["git", "worktree", "list", "--porcelain"], { cwd: repoPath, signal });
    if (listed.exitCode !== 0) return;
    for (const line of listed.stdout.split("\n")) {
      if (!line.startsWith("worktree ")) continue;
      const path = line.slice("worktree ".length).trim();
      const pid = Number(SCAN_ROOT_PATTERN.exec(basename(dirname(path)))?.[1]);
      if (basename(path) !== "worktree" || !pid || pid === process.pid || isProcessAlive(pid)) continue;
      await runCommand(["git", "worktree", "remove", "--force", path], { cwd: repoPath, signal });
      await removeFolder(dirname(path));
    }
  } catch {
    // Best effort: housekeeping must never block a scan.
  }
}

function projectForTarget(
  target: string,
  projects: readonly SnykDependencyProjectInput[],
  trackedFiles: readonly string[],
  packageManager?: string,
): SnykDependencyProjectInput | undefined {
  const normalized = target.replaceAll("\\", "/");
  // Snyk reports every pom.xml under its own path, so Maven graphs match exactly.
  if (packageManager === "maven")
    return projects.find(project => project.packageManager === "maven" && project.targetFile === normalized);
  const containsTarget = (file: string) =>
    posix.dirname(file) === "." || normalized.startsWith(`${posix.dirname(file)}/`);
  const closestLockfile = trackedFiles
    .filter(
      file =>
        ["bun.lock", "pnpm-lock.yaml", "yarn.lock", "package-lock.json", "npm-shrinkwrap.json"].includes(
          posix.basename(file),
        ) && containsTarget(file),
    )
    .sort((left, right) => right.split("/").length - left.split("/").length)[0];
  return projects
    .filter(project => {
      if (project.packageManager === "maven") return false;
      if (packageManager && (project.packageManager === "bun" ? "yarn" : project.packageManager) !== packageManager) {
        return false;
      }
      if (closestLockfile && posix.dirname(closestLockfile) !== posix.dirname(project.targetFile)) return false;
      return containsTarget(project.targetFile);
    })
    .sort((left, right) => right.targetFile.split("/").length - left.targetFile.split("/").length)[0];
}

async function prepareDependencyProjects(
  projects: readonly SnykDependencyProjectInput[],
  worktreePath: string,
  options: Pick<SnykScanOptions, "signal"> & { env: Record<string, string | undefined> },
  dependencies: SnykScannerDependencies,
): Promise<Map<string, SnykDependencyProjectResult>> {
  const unavailable = new Map<string, SnykDependencyProjectResult>();
  for (const project of projects) {
    if (project.discoveryError) {
      unavailable.set(project.targetFile, {
        targetFile: project.targetFile,
        packageManager: project.packageManager,
        status: "failed",
        graphs: [],
        reason: project.discoveryError,
      });
      continue;
    }
    if (project.packageManager === "maven") {
      const mvn = process.platform === "win32" ? "mvn.cmd" : "mvn";
      if (!project.mavenWrapper && !(dependencies.which ?? Bun.which)(mvn))
        unavailable.set(project.targetFile, {
          targetFile: project.targetFile,
          packageManager: "maven",
          status: "skipped",
          graphs: [],
          reason: "Maven not found on PATH. Install Maven or commit the Maven Wrapper (mvnw) to scan pom.xml.",
        });
      continue;
    }
    if (project.packageManager !== "bun") continue;
    throwIfAborted(options.signal);
    let reason: string | null = null;
    let status: "skipped" | "failed" = "failed";
    if (!(dependencies.which ?? Bun.which)(process.platform === "win32" ? "bun.exe" : "bun")) {
      reason = "Bun not found on PATH. Install Bun to scan bun.lock.";
      status = "skipped";
    } else {
      try {
        const lockfilePath = join(worktreePath, project.targetFile);
        const yarnPath = join(worktreePath, project.scanTargetFile);
        const previousYarn = await lstat(yarnPath).catch(error => {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
          return null;
        });
        if (previousYarn && !previousYarn.isFile()) throw new Error("Unsafe Yarn output file.");
        const originalLockfile = await readFile(lockfilePath);
        const conversion = await (dependencies.runCommand ?? runSnykCommand)(
          ["bun", "install", "--yarn", "--frozen-lockfile", "--ignore-scripts"],
          { cwd: join(worktreePath, posix.dirname(project.targetFile)), signal: options.signal, env: options.env },
        );
        throwIfAborted(options.signal);
        if (conversion.exitCode !== 0)
          reason = "Bun lockfile conversion failed. Check Bun and registry access, then rescan.";
        else if (!(await lstat(yarnPath)).isFile()) reason = "Bun conversion did not produce a regular yarn.lock file.";
        else if (!originalLockfile.equals(await readFile(lockfilePath)))
          reason = "Bun conversion changed bun.lock. Rescan with a compatible Bun version.";
      } catch (error) {
        throwIfAborted(options.signal);
        reason =
          (error as NodeJS.ErrnoException).code === "ENOENT"
            ? "Bun conversion could not read or create its lockfiles. Check Bun, then rescan."
            : "Bun lockfile conversion failed. Check Bun and registry access, then rescan.";
      }
    }
    if (reason)
      unavailable.set(project.targetFile, {
        targetFile: project.targetFile,
        packageManager: "bun",
        status,
        graphs: [],
        reason,
      });
  }
  return unavailable;
}

function findingsWithoutUnavailableBun(
  stdout: string,
  projects: readonly SnykDependencyProjectInput[],
  unavailable: ReadonlyMap<string, SnykDependencyProjectResult>,
  trackedFiles: readonly string[],
): unknown {
  const parsed: unknown = JSON.parse(stdout);
  const unavailableBun = new Map([...unavailable].filter(([, project]) => project.packageManager === "bun"));
  if (unavailableBun.size === 0) return parsed;
  const entries = Array.isArray(parsed) ? parsed : [parsed];
  const retained = entries.filter(value => {
    if (!value || typeof value !== "object") return true;
    const entry = value as Record<string, unknown>;
    const target = entry.displayTargetFile ?? entry.targetFile;
    if (
      typeof target !== "string" ||
      !["package.json", "package-lock.json", "yarn.lock", "bun.lock", "pnpm-lock.yaml"].includes(
        posix.basename(target.replaceAll("\\", "/")),
      )
    )
      return true;
    const project = projectForTarget(target, projects, trackedFiles);
    return !project || !unavailableBun.has(project.targetFile);
  });
  return [...retained, ...[...unavailableBun.values()].map(project => ({ error: project.reason }))];
}

export interface SnykProjectFailures {
  count: number;
  /** Repository-relative manifests Snyk named; may be fewer than `count`. */
  targets: string[];
  /** Snyk's reason per named manifest, when it printed one. */
  reasons: Record<string, string>;
}

const NO_PROJECT_FAILURES: SnykProjectFailures = { count: 0, targets: [], reasons: {} };

/** Lines that end a failed project's reason block. */
const REASON_END = /^(?:✗|✔|-{3,}|Testing |Tested )|potential projects? failed to get dependencies/;
/** Reason lines kept per project; the rest is build output. */
const MAX_REASON_LINES = 6;

/**
 * Projects Snyk found but could not resolve (`✗ 1/6 potential projects failed to get dependencies.`, each preceded by
 * `<absolute manifest path>:` and followed by its reason). Snyk prints them only on stderr, and `--json` leaves them
 * out entirely.
 */
export function parseSnykProjectFailures(stderr: string, roots: readonly string[]): SnykProjectFailures {
  const summary =
    /(\d+)\/\d+ potential projects? failed to get dependencies|Failed to get dependencies for all (\d+) potential projects?/.exec(
      stderr,
    );
  if (!summary) return NO_PROJECT_FAILURES;
  const targets = new Set<string>();
  const reasonLines = new Map<string, string[]>();
  let current: string[] | null = null;
  for (const line of stderr.split(/\r?\n/)) {
    const path = /^(.+):$/.exec(line.trim())?.[1];
    if (path && isAbsolute(path)) {
      current = null;
      for (const root of roots) {
        const target = normalizeSnykTargetFile(relative(root, path));
        if (target) {
          targets.add(target);
          current = reasonLines.get(target) ?? [];
          reasonLines.set(target, current);
          break;
        }
      }
      continue;
    }
    if (!line.trim() || REASON_END.test(line.trim())) current = null;
    else if (current && current.length < MAX_REASON_LINES) current.push(line);
  }
  const reasons: Record<string, string> = {};
  for (const [target, lines] of reasonLines) {
    const reason = snykFailureReason(lines, roots);
    if (reason) reasons[target] = reason;
  }
  const count = Math.max(Number(summary[1] ?? summary[2]), targets.size);
  return { count, targets: [...targets].sort(), reasons };
}

/**
 * Snyk's reason for a project without a graph: the pom.xml itself, or the manifest beside the lockfile. Reasons for
 * nested manifests stay with the scan's failed targets, so a parent project never shows a child's failure.
 */
function snykReasonForProject(
  project: SnykDependencyProjectInput,
  reasons: Readonly<Record<string, string>>,
): string | null {
  if (project.packageManager === "maven") return reasons[project.targetFile] ?? null;
  const directory = posix.dirname(project.targetFile);
  const target = Object.keys(reasons).find(file => posix.dirname(file) === directory);
  return target ? reasons[target] : null;
}

async function scanDependencyProjects(
  projects: readonly SnykDependencyProjectInput[],
  unavailable: ReadonlyMap<string, SnykDependencyProjectResult>,
  commandOptions: Parameters<SnykCommandRunner>[1],
  runCommand: SnykCommandRunner,
  trackedFiles: readonly string[],
  registry: () => RegistryLookup | null,
  mavenPoms: () => Promise<PomSource>,
): Promise<{ projects: SnykDependencyProjectResult[]; failures: SnykProjectFailures }> {
  const ready = projects.filter(project => !unavailable.has(project.targetFile));
  if (ready.length === 0) return { projects: [...unavailable.values()], failures: NO_PROJECT_FAILURES };
  let graphs: ReturnType<typeof parseSnykDepGraphs> = [];
  let reason: string | null = null;
  let failures = NO_PROJECT_FAILURES;
  try {
    const scan = await runCommand(["snyk", "test", "--print-graph", "--all-projects", "--dev"], commandOptions);
    throwIfAborted(commandOptions.signal);
    graphs = parseSnykDepGraphs(scan.stdout);
    // Snyk prints realpaths (macOS `/var` is `/private/var`), so match both spellings of the worktree.
    const roots = [commandOptions.cwd, await realpath(commandOptions.cwd).catch(() => commandOptions.cwd)];
    failures = parseSnykProjectFailures(scan.stderr ?? "", roots);
    if (scan.exitCode !== 0 && scan.exitCode !== 1)
      reason = "Snyk dependency graph scan was incomplete. Returned graphs are partial results.";
  } catch (error) {
    throwIfAborted(commandOptions.signal);
    reason =
      error instanceof Error && error.message === "Unsupported Snyk CLI output."
        ? error.message
        : "Snyk dependency graph scan failed. Check Snyk CLI and authentication, then rescan.";
  }
  const pending: Promise<void>[] = [];
  const results = projects.map((project): SnykDependencyProjectResult => {
    const blocked = unavailable.get(project.targetFile);
    if (blocked) return blocked;
    const matches = graphs.filter(
      graph => projectForTarget(graph.targetFile, ready, trackedFiles, graph.packageManager) === project,
    );
    pending.push(...matches.map(graph => applyManifestScopes(graph, commandOptions.cwd)));
    const failure =
      reason ??
      (matches.length === 0
        ? (snykReasonForProject(project, failures.reasons) ??
          (project.packageManager === "maven"
            ? "Snyk returned no dependency graph for this pom.xml. Check that Java and Maven can resolve its dependencies, then rescan."
            : "Snyk returned no dependency graph for this project."))
        : null);
    return {
      targetFile: project.targetFile,
      packageManager: project.packageManager,
      status: failure ? "failed" : "scanned",
      graphs: matches,
      reason: failure,
    };
  });
  await Promise.all(pending);
  await markOverrides(results, commandOptions, registry, mavenPoms);
  return { projects: results, failures };
}

/**
 * Marks what each project's overrides force (asking the registry only when a project has overridden packages) and
 * what Maven's `<dependencyManagement>` pins (reading the local Maven repository only when something is pinned).
 */
async function markOverrides(
  projects: readonly SnykDependencyProjectResult[],
  commandOptions: Parameters<SnykCommandRunner>[1],
  registry: () => RegistryLookup | null,
  mavenPoms: () => Promise<PomSource>,
): Promise<void> {
  const manifests = new Map<string, Promise<Record<string, string>>>();
  const rootRanges = (manifest: string) => {
    const directory = posix.dirname(manifest);
    let ranges = manifests.get(directory);
    if (!ranges) {
      ranges = manifestRanges(commandOptions.cwd, directory);
      manifests.set(directory, ranges);
    }
    return ranges;
  };
  // Every tracked pom.xml is a project, so their paths cover in-repo parents and BOMs.
  const poms = new PomIndex(
    commandOptions.cwd,
    projects.filter(project => project.packageManager === "maven").map(project => project.targetFile),
  );
  for (const project of projects) {
    if (project.graphs.length === 0) continue;
    if (project.packageManager === "maven") {
      const managed = await mavenManagedVersions(poms, project.targetFile);
      throwIfAborted(commandOptions.signal);
      for (const graph of project.graphs) applyMavenManaged(graph, managed);
      if (!project.graphs.some(graph => graph.packages.some(pkg => pkg.pin === "managed"))) continue;
      const local = await mavenPoms();
      for (const graph of project.graphs) await markRemovableManaged(graph, managed, local);
      throwIfAborted(commandOptions.signal);
      continue;
    }
    const rules = await projectOverrideRules(commandOptions.cwd, project);
    throwIfAborted(commandOptions.signal);
    if (rules.length === 0) continue;
    for (const graph of project.graphs) applyOverrideRules(graph, rules, bunSemver);
    if (!project.graphs.some(graph => graph.packages.some(pkg => pkg.pin === "override"))) continue;
    const lookup = registry();
    if (!lookup) continue;
    await markRemovableOverrides(project.graphs, rules, lookup, rootRanges, bunSemver);
    throwIfAborted(commandOptions.signal);
  }
}

const MANIFEST_PACKAGE_MANAGERS = new Set(["npm", "yarn", "pnpm", "bun"]);

/**
 * Snyk can flag runtime packages as dev when dev tools also use them (seen in pnpm graphs). Direct dependencies
 * take their scope from the `package.json` beside the graph instead; without a readable manifest Snyk's flags stay.
 */
export async function applyManifestScopes(graph: SnykDependencyGraph, worktreePath: string): Promise<void> {
  if (!MANIFEST_PACKAGE_MANAGERS.has(graph.packageManager)) return;
  let manifest: Record<string, unknown>;
  try {
    manifest = JSON.parse(await readFile(join(worktreePath, posix.dirname(graph.targetFile), "package.json"), "utf8"));
  } catch {
    return;
  }
  const names = (field: string) => {
    const value = manifest?.[field];
    return value && typeof value === "object" && !Array.isArray(value) ? Object.keys(value) : [];
  };
  const prod = new Set(["dependencies", "optionalDependencies", "peerDependencies"].flatMap(names));
  const dev = new Set(names("devDependencies"));
  const packages = new Map(graph.packages.map(pkg => [pkg.id, pkg.name]));
  const root = graph.nodes.find(node => node.nodeId === graph.rootNodeId);
  const direct = new Set(root?.deps ?? []);
  for (const node of graph.nodes) {
    if (!direct.has(node.nodeId)) continue;
    const name = packages.get(node.pkgId) ?? "";
    if (prod.has(name)) node.scope = "prod";
    else if (dev.has(name)) node.scope = "dev";
  }
}

export async function scanSnykCommit(
  options: SnykScanOptions,
  dependencies: SnykScannerDependencies = {},
): Promise<SnykScanResult> {
  const runCommand = dependencies.runCommand ?? runSnykCommand;
  const cache = new SnykCache({
    root: dependencies.cacheRoot,
    registry: dependencies.registry,
    maxEntries: options.maxCachedScans,
  });
  const sha = await resolveCommitSha(options.repoPath, options.sha, runCommand, options.signal);
  if (!options.force) {
    const cached = await cache.read(options.repoPath, sha);
    throwIfAborted(options.signal);
    if (cached) return cached;
  }
  const result = await scanCommitFiles(options, sha, dependencies);
  const existing = await cache.read(options.repoPath, sha);
  throwIfAborted(options.signal);
  if (!shouldReplaceSnykResult(existing ?? undefined, result, options.replace)) {
    throw new ProviderError(SNYK_BANNER.partialRescan, "partial");
  }
  await cache.write(options.repoPath, result);
  return result;
}

/**
 * What is not committed yet, scanned: a snapshot of the working tree as a commit (working-tree.ts), scanned as a
 * commit is. Never cached: there is no commit to keep it under, and the next change makes it old. It is the
 * uncommitted node's, under its hash.
 */
export async function scanSnykWorkingTree(
  options: Pick<SnykScanOptions, "repoPath" | "token" | "withheld" | "signal">,
  dependencies: SnykScannerDependencies = {},
): Promise<SnykScanResult> {
  const runCommand = dependencies.runCommand ?? runSnykCommand;
  const snapshot = await snapshotWorkingTree(options.repoPath, options.signal, process.env, runCommand);
  throwIfAborted(options.signal);
  const result = await scanCommitFiles(options, snapshot.commit, dependencies);
  return { ...result, sha: UNCOMMITTED_HASH };
}

/**
 * The environment a scan's tools run in: this process's without the variables withheld (each provider's token), in any
 * letter case, as Windows reads them so.
 */
export function toolEnvironment(
  env: Readonly<Record<string, string | undefined>>,
  withheld: readonly string[],
): Record<string, string | undefined> {
  const names = new Set(withheld.map(name => name.toUpperCase()));
  return Object.fromEntries(Object.entries(env).filter(([name]) => !names.has(name.toUpperCase())));
}

/** A commit's files scanned, in a worktree of their own that goes again after: the result, not cached. */
async function scanCommitFiles(
  options: Pick<SnykScanOptions, "repoPath" | "token" | "withheld" | "signal">,
  sha: string,
  dependencies: SnykScannerDependencies,
): Promise<SnykScanResult> {
  const runCommand = dependencies.runCommand ?? runSnykCommand;
  throwIfAborted(options.signal);
  // Before anything is checked out: a command that gives no token (not signed in) says so at once.
  const token = options.token ? await options.token() : process.env.SNYK_TOKEN;
  throwIfAborted(options.signal);
  await removeOrphanedScanWorktrees(options.repoPath, runCommand, options.signal);
  throwIfAborted(options.signal);
  // The PID in the name lets later scans tell orphaned worktrees from another live instance's.
  const temporaryRoot = await mkdtemp(join(tmpdir(), `${SCAN_ROOT_PREFIX}${process.pid}-`));
  const worktreePath = join(temporaryRoot, "worktree");
  try {
    const added = await runCommand(["git", "worktree", "add", "--detach", worktreePath, sha], {
      cwd: options.repoPath,
      signal: options.signal,
    });
    throwIfAborted(options.signal);
    if (added.exitCode !== 0) throw new Error("Unable to create scan worktree.");

    const tracked = await runCommand(["git", "ls-files", "-z"], { cwd: worktreePath, signal: options.signal });
    throwIfAborted(options.signal);
    if (tracked.exitCode !== 0) throw new Error("Unable to inspect dependency projects at the selected commit.");
    const trackedFiles = tracked.stdout.split("\0").filter(Boolean);
    const projects = await discoverSnykDependencyProjects(worktreePath, trackedFiles);
    // The tools run what the repository says (its build, its package manager): none of them gets a provider's token.
    // SNYK_TOKEN too, when Snyk reads its token from another variable: only snyk itself gets one, below.
    const env = toolEnvironment(process.env, [...(options.withheld ?? []), "SNYK_TOKEN"]);
    const unavailable = await prepareDependencyProjects(
      projects,
      worktreePath,
      { signal: options.signal, env },
      dependencies,
    );
    const unavailableBunReason = [...unavailable.values()].find(project => project.packageManager === "bun")?.reason;
    const commandOptions = {
      cwd: worktreePath,
      signal: options.signal,
      env: { ...env, SNYK_TOKEN: token },
    };
    const scan = await runCommand(["snyk", "test", "--json", "--all-projects", "--dev"], commandOptions);
    throwIfAborted(options.signal);
    let result: SnykScanResult | null = null;
    if (scan.exitCode === 2) {
      try {
        const parsed = parseSnykOutput(
          findingsWithoutUnavailableBun(scan.stdout, projects, unavailable, trackedFiles),
          {
            sha,
            scannedAt: (dependencies.now?.() ?? new Date()).toISOString(),
          },
        );
        if (parsed.partial) result = parsed;
      } catch {}
    }

    if (scan.exitCode !== 0 && scan.exitCode !== 1 && !result) {
      // A refused token first: the missing tool would hide it, and a command's token would never be asked anew.
      if (unavailableBunReason && !isSnykAuthFailure(`${scan.stdout}\n${scan.stderr ?? ""}`))
        throw new Error(unavailableBunReason);
      throwScanFailure(scan.stdout, scan.stderr, scan.exitCode, [
        worktreePath,
        await realpath(worktreePath).catch(() => worktreePath),
      ]);
    }

    if (!result) {
      try {
        result = parseSnykOutput(findingsWithoutUnavailableBun(scan.stdout, projects, unavailable, trackedFiles), {
          sha,
          scannedAt: (dependencies.now?.() ?? new Date()).toISOString(),
        });
      } catch (error) {
        if (unavailableBunReason) throw new Error(unavailableBunReason);
        const message = error instanceof Error ? error.message : "invalid JSON";
        addDebugEvent({ source: "Snyk", message: redactDebugValue(message), status: "error" });
        throw new Error("Snyk returned unusable results.");
      }
    }
    let lookup: RegistryLookup | null | undefined;
    const registryScope = (await repositoryIdentity(options.repoPath)).hash;
    // Created once on first use; `null` (no usable pnpm or npm) is remembered too.
    const registry = () => {
      if (lookup === undefined)
        lookup = createRegistryLookup({
          runCommand,
          cwd: commandOptions.cwd,
          // Not Snyk's token either: only snyk itself needs it.
          env,
          scope: registryScope,
          signal: commandOptions.signal,
          which: dependencies.which ?? (command => Bun.which(command)),
          cache: new RegistryCache(dependencies.cacheRoot, dependencies.registry),
        });
      return lookup;
    };
    // Found once, on the first Maven pin: the POMs Maven downloaded while Snyk resolved the tree.
    let localPoms: Promise<PomSource> | undefined;
    const mavenPoms = () => {
      localPoms ??= (
        dependencies.mavenRepository !== undefined
          ? Promise.resolve(dependencies.mavenRepository)
          : mavenLocalRepository({
              home: homedir(),
              env: commandOptions.env ?? process.env,
              worktree: commandOptions.cwd,
            })
      ).then(repository => new LocalRepositoryPoms(repository));
      return localPoms;
    };
    const graphRun = await scanDependencyProjects(
      projects,
      unavailable,
      commandOptions,
      runCommand,
      trackedFiles,
      registry,
      mavenPoms,
    );
    result.dependencyProjects = graphRun.projects;
    // Both runs detect the same projects; only the graph run reports the ones Snyk could not resolve.
    const failedProjects = Math.max(result.failedProjects ?? 0, graphRun.failures.count);
    if (failedProjects > 0) {
      result.partial = true;
      result.failedProjects = failedProjects;
      if (graphRun.failures.targets.length > 0) result.failedTargets = graphRun.failures.targets;
      if (Object.keys(graphRun.failures.reasons).length > 0) result.failureReasons = graphRun.failures.reasons;
    }
    return result;
  } finally {
    await runCommand(["git", "worktree", "remove", "--force", worktreePath], { cwd: options.repoPath }).catch(() => {});
    await removeFolder(temporaryRoot).catch(() => {});
  }
}

export async function getCachedSnykScan(
  repoPath: string,
  sha: string,
  options: {
    cacheRoot?: string;
    registry?: ProviderCacheRegistry;
    maxCachedScans?: SnykCacheLimit;
    touch?: boolean;
  } = {},
): Promise<SnykScanResult | null> {
  return new SnykCache({
    root: options.cacheRoot,
    registry: options.registry,
    maxEntries: options.maxCachedScans,
  }).read(repoPath, sha, {
    touch: options.touch,
  });
}
