/**
 * Builds the demo's folder: two repositories with a local stand-in for GitHub, the config, the fake command line
 * tools, and the environment the app runs in. Everything the app reads or writes stays inside the folder, on every
 * OS: home, config, cache and temp files all point into it.
 */

import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import { storageRoot } from "../../src/adapters/system/storage-path";
import { importHistory } from "./history";
import { type DemoOptions, PROVIDERS, providerError } from "./options";
import type { Manifest } from "./packages";
import {
  FEATURE_BRANCH,
  LANE_BRANCHES,
  NOTIFICATIONS_APP,
  notificationsHistory,
  SHOP_README,
  shopHistory,
  webHistory,
} from "./repositories";
import {
  BROWSER_COMMANDS,
  CLIPBOARD_COMMANDS,
  COMMIT_KEY,
  DEMO_STATE_ENV,
  type DemoState,
  GITHUB_REPOS,
  JENKINS_ROOT,
  NAMESPACES,
  OPENSHIFT_CONSOLE,
  OPENSHIFT_SERVER,
  REMOTES_ENV,
} from "./scenario";

import { SONAR_PROJECT, SONAR_SERVER } from "./sonar";

const here = import.meta.dir;

export const TOKEN_ENV = {
  github: "GITHUB_TOKEN",
  jenkins: "JENKINS_TOKEN",
  openshift: "OPENSHIFT_TOKEN",
  snyk: "SNYK_TOKEN",
  sonar: "SONAR_TOKEN",
} as const;

export interface DemoWorld {
  root: string;
  /** The repository the demo opens. */
  repoPath: string;
  statePath: string;
  /** The app's environment. */
  env: Record<string, string>;
}

/**
 * Variables of the user's that the app does not get: what points Git, a provider, a package manager, ssh, Kubernetes
 * or a proxy elsewhere, the folders the demo sets inside itself, and OpenTUI's debug switches (`OTUI_STDIN_LOG` and
 * others write files wherever they point).
 */
const LEFT_OUT_ENV =
  /^(GIT_|SNYK_|GITHUB_|GH_|JENKINS_|OPENSHIFT_|KUBE|NPM_CONFIG_|PNPM_|SSH_|XDG_|CODEPULSE_|OTUI_)|^((HTTPS?|ALL|NO|FTP)_PROXY|BUN_RUNTIME_TRANSPILER_CACHE_PATH)$/i;

/** Sets a variable, dropping other spellings first: Windows names are case-insensitive (`Path` is `PATH`). */
function setEnv(env: Record<string, string>, key: string, value: string | undefined) {
  if (process.platform === "win32") {
    for (const name of Object.keys(env)) if (name.toUpperCase() === key.toUpperCase()) delete env[name];
  } else {
    delete env[key];
  }
  if (value !== undefined) env[key] = value;
}

/** Git with the demo's environment, in `cwd`. */
function gitRunner(env: Record<string, string>) {
  return (cwd: string, args: string[], extra: Record<string, string> = {}, stdin?: string | Uint8Array): string => {
    const result = Bun.spawnSync(["git", ...args], {
      cwd,
      env: { ...env, ...extra },
      stdin: stdin === undefined ? "ignore" : typeof stdin === "string" ? new TextEncoder().encode(stdin) : stdin,
    });
    if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr.toString()}`);
    return result.stdout.toString().trim();
  };
}

const COMPILE_FLAGS = ["--no-compile-autoload-bunfig", "--no-compile-autoload-dotenv"];

/** The fake CLIs as one Windows executable: Windows runs neither shell scripts nor unknown `.cmd` shims for Snyk. */
function compiledFakeCli(): string {
  const hash = createHash("sha256");
  for (const name of readdirSync(here).sort()) if (name.endsWith(".ts")) hash.update(readFileSync(join(here, name)));
  hash.update(Bun.version);
  hash.update(COMPILE_FLAGS.join(" "));
  const directory = join(here, "..", "..", "node_modules", ".cache", "codepulse-demo", hash.digest("hex").slice(0, 16));
  const executable = join(directory, process.platform === "win32" ? "fake-cli.exe" : "fake-cli");
  if (!existsSync(executable)) {
    mkdirSync(directory, { recursive: true });
    // Built under a name of its own, then moved into place: plays started at once (the demo's tests) would otherwise
    // write the same file, and Windows refuses to replace one another process runs (EPERM).
    const own = join(directory, `build-${process.pid}-${Date.now()}${process.platform === "win32" ? ".exe" : ""}`);
    // It runs inside other folders (a scan's worktree, this repository): their bunfig.toml and .env are not its own.
    const build = Bun.spawnSync([
      process.execPath,
      "build",
      "--compile",
      ...COMPILE_FLAGS,
      join(here, "fake-cli.ts"),
      "--outfile",
      own,
    ]);
    if (build.exitCode !== 0) throw new Error(`Building the demo's fake CLIs failed: ${build.stderr.toString()}`);
    try {
      renameSync(own, executable);
    } catch (error) {
      // Another play put the same build there first: it is used, this one goes.
      rmSync(own, { force: true });
      if (!existsSync(executable)) throw error;
    }
  }
  return executable;
}

/** Puts the fake `snyk`, `npm` and `pnpm` in `bin`: shell scripts on macOS and Linux, a compiled one on Windows. */
export function installFakeCli(bin: string, names: readonly string[], compiled = process.platform === "win32") {
  if (compiled) {
    const executable = compiledFakeCli();
    const extension = process.platform === "win32" ? ".exe" : "";
    for (const name of names) {
      const target = join(bin, `${name}${extension}`);
      try {
        linkSync(executable, target);
      } catch {
        copyFileSync(executable, target);
      }
      chmodSync(target, 0o755);
    }
    return;
  }
  for (const name of names) {
    const target = join(bin, name);
    writeFileSync(target, `#!/bin/sh\nexec "${process.execPath}" "${join(here, "fake-cli.ts")}" ${name} "$@"\n`);
    chmodSync(target, 0o755);
  }
}

/**
 * Git for Windows' `cmd` folder, which holds only Git's own programs. The `git` on PATH may be a shim in a package
 * manager's folder (Scoop, Chocolatey) next to every other tool it installed, a real `snyk` among them. Git's exec
 * path is `<root>/mingw64/libexec/git-core` (`clangarm64` on ARM64); an unknown layout keeps git's own folder.
 */
export function windowsGitFolder(git: string, execPath: string | null, exists: (path: string) => boolean): string {
  if (execPath) {
    const cmd = join(execPath, "..", "..", "..", "cmd");
    if (exists(join(cmd, "git.exe"))) return cmd;
  }
  return dirname(git);
}

/**
 * The PATH the app gets: the fake CLIs first, then Git and the system's own tools. Nothing else, so a real `snyk`,
 * `npm` or `pnpm` installed next to Git can never answer instead of a fake (or reach the network).
 */
function demoPath(bin: string): string {
  const git = Bun.which("git");
  if (!git) throw new Error("The demo needs Git on PATH.");
  if (process.platform === "win32") {
    const system = process.env.SystemRoot ?? "C:\\Windows";
    const execPath = Bun.spawnSync([git, "--exec-path"], { stdout: "pipe", stderr: "ignore" });
    const folder = windowsGitFolder(git, execPath.success ? execPath.stdout.toString().trim() : null, existsSync);
    return [bin, folder, join(system, "System32"), system, join(system, "System32", "Wbem")].join(delimiter);
  }
  symlinkSync(realpathSync(git), join(bin, "git"));
  return [bin, "/usr/bin", "/bin", "/usr/sbin", "/sbin"].join(delimiter);
}

export const DEMO_TEMPLATE_ENV = "CODEPULSE_DEMO_TEMPLATE";

/** Builds the deterministic Git repositories once so repeated headless runs (goldens) can clone the folder instead of running Git ~35 times each. */
export function createWorldTemplate(now: number): string {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "codepulse-demo-template-"));
  try {
    const code = join(root, "code");
    const remotes = join(root, "remotes");
    const bin = join(root, "bin");
    const home = join(root, "home");
    for (const d of [join(code, "shop"), join(code, "shop-web"), join(code, NOTIFICATIONS_APP), remotes, bin, home])
      mkdirSync(d, { recursive: true });
    writeFileSync(join(home, ".gitconfig"), "");
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !LEFT_OUT_ENV.test(k)) env[k] = v;
    for (const [k, v] of Object.entries({
      HOME: home,
      USERPROFILE: home,
      PATH: demoPath(bin),
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: join(home, ".gitconfig"),
      GIT_TERMINAL_PROMPT: "0",
      GIT_SSH_VARIANT: "simple",
      GIT_SSH_COMMAND: `"${process.execPath.replaceAll("\\", "/")}" "${join(here, "fake-ssh.ts").replaceAll("\\", "/")}"`,
      [REMOTES_ENV]: remotes,
    }))
      setEnv(env, k, v);
    const { shas, webShas } = populateRepos(code, remotes, now, gitRunner(env));
    writeFileSync(join(root, "template.json"), JSON.stringify({ now, shas, webShas }));
    return root;
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
}

function populateRepos(
  code: string,
  remotes: string,
  now: number,
  git: ReturnType<typeof gitRunner>,
): { shas: Record<string, string>; webShas: Record<string, string> } {
  const shop = join(code, "shop");
  const web = join(code, "shop-web");
  const notifications = join(code, NOTIFICATIONS_APP);

  // ── shop: the repository the demo opens (its history: repositories.ts) ──
  for (const repo of GITHUB_REPOS)
    git(remotes, ["init", "-q", "--bare", "-b", "main", `${repo.owner}/${repo.repo}.git`]);
  git(shop, ["init", "-q", "-b", "main"]);
  git(shop, ["remote", "add", "origin", "git@github.com:demo/shop.git"]);
  const shas = importHistory(shop, shopHistory(), now, git);
  // On origin: the shared branches, the remote-only dashboard branch, and the commit phase 2 lands on origin/dev.
  git(shop, [
    "push",
    "-q",
    "origin",
    "main",
    "dev",
    FEATURE_BRANCH,
    "release/1.x",
    "gh-pages",
    "feature/metrics-dashboard",
    "refs/demo/next-dev",
    "--tags",
  ]);
  git(shop, ["update-ref", "-d", "refs/demo/next-dev"]);
  git(shop, ["branch", "-q", "-D", "feature/metrics-dashboard"]);
  git(shop, ["fetch", "-q", "origin"]);
  for (const branch of ["main", "dev", FEATURE_BRANCH, "release/1.x", "gh-pages"])
    git(shop, ["branch", "-q", "-u", `origin/${branch}`, branch]);
  // release/1.x is one commit behind origin: someone else pushed the 1.4.2 release.
  git(shop, ["branch", "-q", "-f", "release/1.x", shas.rel141]);
  // staging is on origin only, one commit past main, never fetched here: PR #127's target. Opening the pull request
  // fetches it, with refs/pull/127/head (GitHub keeps one for every pull request, a fork's too).
  const shopRemote = join(remotes, "demo/shop.git");
  const stagingDate = new Date(now - 26 * 60 * 60_000).toISOString();
  shas.staging = git(
    shopRemote,
    ["commit-tree", `${shas.readme}^{tree}`, "-p", shas.readme ?? "", "-m", "chore(staging): deploy main"],
    {
      GIT_AUTHOR_NAME: "Demo Dev",
      GIT_AUTHOR_EMAIL: "demo.dev@demo.invalid",
      GIT_COMMITTER_NAME: "Demo Dev",
      GIT_COMMITTER_EMAIL: "demo.dev@demo.invalid",
      GIT_AUTHOR_DATE: stagingDate,
      GIT_COMMITTER_DATE: stagingDate,
    },
  );
  git(shopRemote, ["update-ref", "refs/heads/staging", shas.staging]);
  git(shopRemote, ["update-ref", "refs/pull/127/head", shas.dash3 ?? ""]);

  writeFileSync(join(shop, "README.md"), `${SHOP_README}\nTODO: say how long the retry waits before giving up.\n`);
  const stashDate = new Date(now - 2 * 60_000).toISOString();
  git(
    shop,
    ["stash", "push", "-q", "-m", "WIP on payments: try a shorter retry delay before giving up on the payment gateway"],
    {
      GIT_AUTHOR_NAME: "Demo Dev",
      GIT_AUTHOR_EMAIL: "demo.dev@demo.invalid",
      GIT_COMMITTER_NAME: "Demo Dev",
      GIT_COMMITTER_EMAIL: "demo.dev@demo.invalid",
      GIT_AUTHOR_DATE: stashDate,
      GIT_COMMITTER_DATE: stashDate,
    },
  );

  // ── shop-web: a second repository in the group, for the project switcher ──
  git(web, ["init", "-q", "-b", "main"]);
  git(web, ["remote", "add", "origin", "git@github.com:demo/shop-web.git"]);
  const webShas = importHistory(web, webHistory(), now, git);
  git(web, ["push", "-q", "origin", "main", "dev"]);
  git(web, ["fetch", "-q", "origin"]);
  git(web, ["branch", "-q", "-u", "origin/main", "main"]);
  git(web, ["branch", "-q", "-u", "origin/dev", "dev"]);
  // For ctrl+f's warnings: main is behind origin/main while a file has changes, and dev has a commit of its own.
  git(web, ["reset", "-q", "--hard", webShas.prices]);
  git(web, ["update-ref", "refs/heads/dev", webShas.carousel]);
  git(web, ["update-ref", "-d", "refs/demo/local-dev"]);
  writeFileSync(join(web, "README.md"), "# shop-web\n\nThe shop's storefront. Run `bun run dev` to start it.\n");

  // ── customer-notification-service: a third app with a long name, Git only ──
  const notificationsRemote = join(remotes, `${NOTIFICATIONS_APP}.git`);
  git(remotes, ["init", "-q", "--bare", "-b", "main", notificationsRemote]);
  git(notifications, ["init", "-q", "-b", "main"]);
  git(notifications, ["remote", "add", "origin", notificationsRemote]);
  importHistory(notifications, notificationsHistory(), now, git);
  git(notifications, ["push", "-q", "origin", "main"]);
  git(notifications, ["fetch", "-q", "origin"]);
  git(notifications, ["branch", "-q", "-u", "origin/main", "main"]);

  return { shas, webShas };
}

/**
 * Builds the folder. `now` dates the commits: the real time for the interactive demo, a fixed one for `--play`, so
 * commit hashes and dates come out the same every run.
 */
export function buildWorld(options: DemoOptions, now: number): DemoWorld {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "codepulse-demo-"));
  try {
    return fillWorld(root, options, now);
  } catch (error) {
    rmSync(root, { recursive: true, force: true });
    throw error;
  }
}

function fillWorld(root: string, options: DemoOptions, now: number): DemoWorld {
  const home = join(root, "home");
  const code = join(home, "code");
  const shop = join(code, "shop");
  const web = join(code, "shop-web");
  const notifications = join(code, NOTIFICATIONS_APP);
  const remotes = join(root, "remotes");
  const bin = join(root, "bin");
  const temp = join(root, "tmp");
  const statePath = join(root, "state.json");
  for (const directory of [shop, web, notifications, remotes, bin, temp]) mkdirSync(directory, { recursive: true });

  // The app's environment: the user's, minus anything that points Git, a provider, a package manager, ssh,
  // Kubernetes or a proxy at real data or credentials, and minus folders and caches the demo sets inside itself.
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined || LEFT_OUT_ENV.test(key)) continue;
    env[key] = value;
  }
  const appData = join(home, "AppData");
  const settings: Record<string, string | undefined> = {
    HOME: home,
    USERPROFILE: home,
    APPDATA: join(appData, "Roaming"),
    LOCALAPPDATA: join(appData, "Local"),
    XDG_CONFIG_HOME: join(home, ".config"),
    XDG_CACHE_HOME: join(home, ".cache"),
    XDG_DATA_HOME: join(home, ".local", "share"),
    XDG_STATE_HOME: join(home, ".local", "state"),
    TMPDIR: temp,
    TEMP: temp,
    TMP: temp,
    PATH: demoPath(bin),
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: join(home, ".gitconfig"),
    GIT_TERMINAL_PROMPT: "0",
    // `git fetch` from git@github.com:demo/… reaches the local remotes instead (scripts/demo/fake-ssh.ts).
    GIT_SSH_VARIANT: "simple",
    GIT_SSH_COMMAND: `"${process.execPath.replaceAll("\\", "/")}" "${join(here, "fake-ssh.ts").replaceAll("\\", "/")}"`,
    [REMOTES_ENV]: remotes,
    [DEMO_STATE_ENV]: statePath,
  };
  // Headless output must not depend on the machine: one time zone and language for dates.
  if (options.play !== null) {
    settings.TZ = "UTC";
    settings.LANG = "en_US.UTF-8";
    settings.LC_ALL = undefined;
    settings.LC_TIME = undefined;
  }
  for (const provider of PROVIDERS)
    settings[TOKEN_ENV[provider]] = providerError(options, provider) === "no-token" ? undefined : "demo";
  for (const [key, value] of Object.entries(settings)) setEnv(env, key, value);
  for (const directory of [settings.APPDATA, settings.LOCALAPPDATA, settings.XDG_CONFIG_HOME]) {
    if (directory) mkdirSync(directory, { recursive: true });
  }
  writeFileSync(join(home, ".gitconfig"), "");

  const cliNames = providerError(options, "snyk") === "no-cli" ? ["npm", "pnpm"] : ["snyk", "npm", "pnpm"];
  installFakeCli(bin, [...cliNames, ...BROWSER_COMMANDS, ...CLIPBOARD_COMMANDS]);

  const git = gitRunner(env);
  const templateDir = process.env[DEMO_TEMPLATE_ENV];
  let shas: Record<string, string>;
  let webShas: Record<string, string>;
  let fromTemplate = false;
  if (templateDir && existsSync(join(templateDir, "template.json"))) {
    const meta = JSON.parse(readFileSync(join(templateDir, "template.json"), "utf8")) as {
      now: number;
      shas: Record<string, string>;
      webShas: Record<string, string>;
    };
    if (meta.now === now) {
      cpSync(join(templateDir, "code"), code, { recursive: true });
      cpSync(join(templateDir, "remotes"), remotes, { recursive: true });
      git(notifications, ["remote", "set-url", "origin", join(remotes, `${NOTIFICATIONS_APP}.git`)]);
      shas = meta.shas;
      webShas = meta.webShas;
      fromTemplate = true;
    } else {
      ({ shas, webShas } = populateRepos(code, remotes, now, git));
    }
  } else {
    ({ shas, webShas } = populateRepos(code, remotes, now, git));
  }

  // --dirty: changes not committed yet, for the uncommitted node and Snyk's scan of the working tree: axios pinned
  // back to a version with a known advisory, an edited file and a new one.
  if (options.dirty) {
    const manifest = JSON.parse(readFileSync(join(shop, "package.json"), "utf8")) as Manifest;
    manifest.dependencies = { ...manifest.dependencies, axios: "1.5.1" };
    writeFileSync(join(shop, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
    writeFileSync(join(shop, "README.md"), `${SHOP_README}\nTODO: say how long the retry waits before giving up.\n`);
    writeFileSync(join(shop, "retry-notes.md"), "# Retry\n\nThree tries, a second apart, then give up.\n");
  }

  // The last fetch, 12 minutes before the demo's now: Git dates it by the real clock, the headless app runs on the
  // demo's, so the menu's Fetch remote age would not make sense.
  const fetchedAt = new Date(now - 12 * 60_000);
  for (const repo of [shop, web, notifications]) utimesSync(join(repo, ".git", "FETCH_HEAD"), fetchedAt, fetchedAt);

  const state: DemoState = {
    root,
    repoPath: shop,
    webRepoPath: web,
    remotes,
    shas,
    webShas,
    // The branches Jenkins has jobs for (with OLD_BRANCHES, more than it reads).
    branches: ["main", "dev", FEATURE_BRANCH, ...LANE_BRANCHES],
    unseenSha: "c0ffee5e7a1b2c3d4e5f60718293a4b5c6d7e8f9",
    providers: options.providers,
    latency: options.latency,
    live: options.live,
    headless: options.play !== null,
  };
  writeFileSync(statePath, JSON.stringify(state, null, 2));

  // ── config ─────────────────────────────────────────────────────────────────
  const enabled = (provider: (typeof PROVIDERS)[number]) => options.providers[provider] !== "off";
  const autoFetchSeconds = options.live !== null ? 30 : 0;
  const shopProviders = {
    github: { enabled: enabled("github"), tokenEnvVar: TOKEN_ENV.github },
    jenkins: {
      enabled: enabled("jenkins"),
      username: "demo",
      tokenEnvVar: TOKEN_ENV.jenkins,
      jobs: [{ url: JENKINS_ROOT }],
    },
    openshift: {
      enabled: enabled("openshift"),
      serverUrl: OPENSHIFT_SERVER,
      consoleUrl: OPENSHIFT_CONSOLE,
      tokenEnvVar: TOKEN_ENV.openshift,
      namespaces: [...NAMESPACES],
      commitShaAnnotation: COMMIT_KEY,
    },
    // Branch tips scan by themselves when the Snyk view opens; other commits wait for Scan commit.
    snyk: { enabled: enabled("snyk"), tokenEnvVar: TOKEN_ENV.snyk, autoScanBranches: ["main", "dev"] },
    sonar: {
      enabled: enabled("sonar"),
      url: SONAR_SERVER,
      tokenEnvVar: TOKEN_ENV.sonar,
      projects: [{ key: SONAR_PROJECT.key }],
    },
  };
  const common = { group: "demo", autoFetchSeconds, ...(options.theme ? { theme: options.theme } : {}) };
  // The app looks a repository up under the folder Git names, which on Windows can be spelled other than the one here
  // (a short folder name like RUNNER~1 in the temp path, or another letter case): the config uses Git's.
  const known = (repo: string) =>
    fromTemplate && process.platform !== "win32" ? resolve(repo) : resolve(git(repo, ["rev-parse", "--show-toplevel"]));
  const repos: Record<string, unknown> = {
    // Its Jenkins, OpenShift and Sonar are set up but off: the guided setup offers their values, its job, namespaces and
    // project too, and copies all but those.
    [known(web)]: {
      appName: "shop-web",
      ...common,
      providers: {
        github: shopProviders.github,
        jenkins: {
          enabled: false,
          username: "demo",
          tokenEnvVar: TOKEN_ENV.jenkins,
          jobs: [{ url: `${JENKINS_ROOT}-web` }],
        },
        openshift: {
          enabled: false,
          serverUrl: OPENSHIFT_SERVER,
          consoleUrl: OPENSHIFT_CONSOLE,
          tokenEnvVar: TOKEN_ENV.openshift,
          namespaces: [...NAMESPACES],
        },
        snyk: { ...shopProviders.snyk, autoScanBranches: ["main"] },
        sonar: {
          enabled: false,
          url: SONAR_SERVER,
          tokenEnvVar: TOKEN_ENV.sonar,
          projects: [{ key: "7_shop:shop-web" }],
        },
      },
    },
  };
  // Another theme and GitHub's token from a command: the setup offers them beside shop-web's. A made-up command, never
  // a real one: the demo never runs it, but a play typing a real credential command alarms endpoint security.
  repos[known(notifications)] = {
    appName: NOTIFICATIONS_APP,
    ...common,
    theme: options.theme ?? "nord",
    providers: { github: { enabled: false, tokenFrom: "command", tokenCommand: "demo-vault read github" } },
  };
  // --setup: the config leaves shop out, so shop opens on the welcome screen.
  if (!options.setup) repos[known(shop)] = { appName: "shop", ...common, providers: shopProviders };
  const configDir = storageRoot("config", process.platform, home, env);
  mkdirSync(configDir, { recursive: true });
  writeFileSync(join(configDir, "config.json"), `${JSON.stringify({ repos }, null, 2)}\n`);

  return { root, repoPath: shop, statePath, env };
}
