import { existsSync, statSync } from "node:fs";
import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { BANNER, classifyGitFailure, debugError } from "../../core/banner";
import {
  ALL_BRANCH_REVISIONS,
  buildCommitLogArgs,
  type FastForwardResult,
  GIT_LOG_FORMAT,
  parseCommitLine,
  parseStashEntry,
  parseTagLine,
  parseTrackInfo,
  RS,
  STASH_FORMAT,
} from "../../core/git/log";
import { parseDiffTreeOutput } from "../../core/git/status";
import type { Branch, Commit, CommitDetail, TagInfo } from "../../core/git/types";
import { runGit } from "./repo-git";
import { gitFolders, gitFoldersOf, knowGitFolders } from "./repo-watch";

export { parseBlameOutput, parseUnifiedDiff } from "../../core/git/diff";
export type { WorkingTreeStatus } from "../../core/git/status";
export { parseDiffTreeOutput, parseStatusPorcelain } from "../../core/git/status";
export { getFileBlame, getFileContent, getFileDiff } from "./repo-diff";
export { runGit } from "./repo-git";
export {
  getStagedFiles,
  getStashFiles,
  getUncommittedDetail,
  getUnstagedFiles,
  getUntrackedFiles,
  getWorkingTreeStatus,
} from "./repo-status";

/** The configured remote names (e.g. ["origin", "upstream"]). */
async function getRemoteNames(repoPath: string, signal?: AbortSignal): Promise<Set<string>> {
  const { stdout, exitCode } = await runGit(repoPath, ["remote"], signal);
  if (exitCode !== 0) return new Set();
  return new Set(
    stdout
      .trim()
      .split("\n")
      .map(r => r.trim())
      .filter(Boolean),
  );
}

export async function getCommits(
  repoPath: string,
  options: {
    maxCount?: number;
    skip?: number;
    branch?: string;
    all?: boolean;
  } = {},
  signal?: AbortSignal,
): Promise<Commit[]> {
  const args = buildCommitLogArgs(options);

  // Full decorations (buildCommitLogArgs) tell local branches from remote ones without the remote names.
  const { stdout, stderr, exitCode } = await runGit(repoPath, args, signal);

  if (exitCode !== 0) {
    if (stderr.trim()) debugError("Git", stderr.trim());
    throw new Error(BANNER.git.logFailed);
  }

  const commits: Commit[] = [];
  for (const line of stdout.trim().split("\n")) {
    if (!line.trim()) continue;
    const commit = parseCommitLine(line);
    if (commit) commits.push(commit);
  }

  return commits;
}

export async function getBranches(repoPath: string, signal?: AbortSignal): Promise<Branch[]> {
  // The full ref name tells a local branch named origin/x (refs/heads/origin/x) from a remote's (refs/remotes/…).
  const branchResult = await runGit(
    repoPath,
    [
      "branch",
      "-a",
      `--format=%(HEAD)${RS}%(refname)${RS}%(objectname)${RS}%(upstream:short)${RS}%(upstream:track,nobracket)${RS}%(symref)`,
    ],
    signal,
  );

  if (branchResult.exitCode !== 0) return [];

  return branchResult.stdout
    .trim()
    .split("\n")
    .filter(l => l.trim())
    .filter(line => {
      // Filter out symbolic refs (e.g. origin/HEAD -> origin/develop)
      const parts = line.split(RS);
      const symref = parts[5]?.trim();
      return !symref;
    })
    .map(line => {
      const [head, ref, lastCommitHash, upstream, track] = line.split(RS);
      const fullName = ref.trim();
      const isRemote = fullName.startsWith("refs/remotes/");
      // Git's own rows ("(HEAD detached at …)") have no refs/ name and stay as Git writes them.
      const trimmedName = isRemote
        ? fullName.slice("refs/remotes/".length)
        : fullName.startsWith("refs/heads/")
          ? fullName.slice("refs/heads/".length)
          : fullName;

      const branch: Branch = {
        name: trimmedName,
        isCurrent: head.trim() === "*",
        isRemote,
        lastCommitHash: lastCommitHash?.trim() ?? "",
      };

      // Upstream tracking info (only meaningful for local branches)
      const trimmedUpstream = upstream?.trim();
      if (trimmedUpstream) {
        branch.upstream = trimmedUpstream;
        const trackInfo = parseTrackInfo(track ?? "");
        if (trackInfo.ahead != null) branch.ahead = trackInfo.ahead;
        if (trackInfo.behind != null) branch.behind = trackInfo.behind;
      }

      return branch;
    });
}

export async function getTagDetails(repoPath: string, signal?: AbortSignal): Promise<Map<string, TagInfo>> {
  const format = `%(refname)${RS}%(objecttype)${RS}%(taggername)${RS}%(taggerdate:iso-strict)${RS}%(contents:subject)`;
  const { stdout, exitCode } = await runGit(repoPath, ["for-each-ref", `--format=${format}`, "refs/tags/"], signal);

  const result = new Map<string, TagInfo>();
  if (exitCode !== 0) return result;

  for (const line of stdout.trim().split("\n")) {
    if (!line.trim()) continue;
    const tag = parseTagLine(line);
    if (tag) result.set(tag.name, tag);
  }

  return result;
}

/**
 * The newest tag on a commit's history, itself included, and the commit it is on, or null without one. The newest by
 * date (an annotated tag's own, else its commit's), then by version. It throws when Git can't say.
 */
export async function getLatestTag(repoPath: string, sha: string): Promise<{ name: string; sha: string } | null> {
  const { stdout, stderr, exitCode } = await runGit(repoPath, [
    "for-each-ref",
    `--merged=${sha}`,
    // The last sort counts first.
    "--sort=-version:refname",
    "--sort=-creatordate",
    "--count=1",
    `--format=%(refname:strip=2)${RS}%(objectname)${RS}%(*objectname)`,
    "refs/tags/",
  ]);
  if (exitCode !== 0)
    throw new Error(
      stderr
        .trim()
        .split("\n")[0]
        .replace(/^(error|fatal): /, "") || `git for-each-ref ended with ${exitCode}`,
    );
  const [name, object, tagged] = stdout.trim().split(RS);
  // An annotated tag is an object of its own: `*` is the commit it points to.
  return name && object ? { name, sha: tagged || object } : null;
}

// ── Stash support ─────────────────────────────────────────────────────

/**
 * Fetch all stash entries as synthetic Commit objects.
 * Each stash commit's parents[0] is the HEAD commit at the time of stashing,
 * which allows buildGraph to connect the stash to the correct point in history.
 */
export async function getStashList(repoPath: string, signal?: AbortSignal): Promise<Commit[]> {
  // No stash, no `git stash list`: a stash keeps its ref and its log as files. Not so in a reftable repository (its
  // refs live in .git/reftable) or a linked worktree (.git is a file): Git is asked there.
  try {
    const gitDir = join(repoPath, ".git");
    if (
      statSync(gitDir).isDirectory() &&
      !existsSync(join(gitDir, "reftable")) &&
      !existsSync(join(gitDir, "refs", "stash")) &&
      !existsSync(join(gitDir, "logs", "refs", "stash"))
    )
      return [];
  } catch {}
  const { stdout, exitCode } = await runGit(repoPath, ["stash", "list", `--format=${STASH_FORMAT}`], signal);

  if (exitCode !== 0 || !stdout.trim()) return [];

  const stashes: Commit[] = [];
  for (const line of stdout.trim().split("\n")) {
    if (!line.trim()) continue;
    const entry = parseStashEntry(line);
    if (entry) stashes.push(entry);
  }

  return stashes;
}

export async function getCommitDetail(
  repoPath: string,
  hash: string,
  existingCommit?: Commit,
  signal?: AbortSignal,
): Promise<CommitDetail | null> {
  // Get full commit message ("--" after the revision prevents the hash
  // from being mistaken for a path if it matches a filename)
  const msgProc = runGit(repoPath, ["log", "-1", "--format=%B", hash, "--"], signal);

  // Use existing commit info if provided (avoids a redundant git log subprocess)
  let commit: Commit;
  if (existingCommit) {
    commit = existingCommit;
  } else {
    // Fetch metadata for a single commit by its hash.
    // Place hash before "--" so git treats it as a revision, not a path.
    const lookupResult = await runGit(
      repoPath,
      ["log", "-1", "--topo-order", "--decorate=full", `--format=${GIT_LOG_FORMAT}`, hash, "--"],
      signal,
    );
    if (signal?.aborted) return null;
    if (lookupResult.exitCode !== 0 || !lookupResult.stdout.trim()) return null;
    const parsed = parseCommitLine(lookupResult.stdout.trim().split("\n")[0]);
    if (!parsed) return null;
    commit = parsed;
  }

  // Single diff-tree call: --raw gives status letters, --numstat gives +/- stats.
  // Git outputs the raw lines first, then a blank separator, then numstat lines.
  // --root lists the initial commit's files; merges diff against their first parent
  // (one-revision diff-tree prints nothing for merges).
  const revisions = commit.parents.length > 1 ? [`${hash}^1`, hash] : [hash];
  const [msgResult, diffResult] = await Promise.all([
    msgProc,
    runGit(
      repoPath,
      ["diff-tree", "--root", "--no-commit-id", "-r", "--raw", "--numstat", "-z", ...revisions, "--"],
      signal,
    ),
  ]);
  if (signal?.aborted) return null;
  // A failed read is an error, not a commit without a message or files.
  const failed = [msgResult, diffResult].find(result => result.exitCode !== 0);
  if (failed) throw new Error(failed.stderr.trim() || "git could not read the commit");

  const fullMessage = msgResult.stdout;
  const files = parseDiffTreeOutput(diffResult.stdout);

  const lines = fullMessage.trim().split("\n");

  return {
    ...commit,
    body: lines.slice(1).join("\n").trim(),
    files,
  };
}

export async function getCurrentBranch(repoPath: string, signal?: AbortSignal): Promise<string> {
  const { stdout, exitCode } = await runGit(repoPath, ["rev-parse", "--abbrev-ref", "HEAD"], signal);
  if (exitCode !== 0) return "";
  return stdout.trim();
}

/** Resolve any path inside a repo to its git top-level directory. */
export async function getRepoRoot(repoPath: string, signal?: AbortSignal): Promise<string | null> {
  // Its Git folders in the same process: the last fetch and the fingerprint then start none of their own.
  const { stdout, exitCode } = await runGit(
    repoPath,
    ["rev-parse", "--show-toplevel", "--git-dir", "--git-common-dir"],
    signal,
  );
  if (exitCode !== 0) return null;
  // Only Git's line ends go: a folder's name may end in a space.
  const [root, ...dirs] = stdout.split(/\r?\n/);
  if (!root) return null;
  const known = gitFoldersOf(repoPath, dirs);
  if (known) knowGitFolders(root, known);
  return root;
}

/**
 * A remote as the app shows and copies it: a token or password in an http(s) address (`https://user:ghp_…@host/…`)
 * goes. An ssh user (`git@host:x`, `ssh://git@host/x`) stays: the address needs it, and it is no secret.
 */
const withoutCredentials = (url: string) => url.replace(/^(https?:\/\/)[^@/]+@/i, "$1");

export async function getRemoteUrl(repoPath: string, signal?: AbortSignal): Promise<string> {
  try {
    // Try "origin" first (most common), then fall back to the first available remote
    const { stdout, exitCode } = await runGit(repoPath, ["remote", "get-url", "origin"], signal);
    if (exitCode === 0 && stdout.trim()) return withoutCredentials(stdout.trim());

    // Fallback: pick the first remote name and get its URL
    const remoteNames = await getRemoteNames(repoPath, signal);
    for (const name of remoteNames) {
      const result = await runGit(repoPath, ["remote", "get-url", name], signal);
      if (result.exitCode === 0 && result.stdout.trim()) return withoutCredentials(result.stdout.trim());
    }
    return "";
  } catch {
    return "";
  }
}

/**
 * What `git --version` prints, or null when Git can't run: not installed, not on PATH. Distinguishes "no Git" (and,
 * read by the core, "Git too old") from "not a git repo".
 */
export async function gitVersion(): Promise<string | null> {
  try {
    const proc = Bun.spawn(["git", "--version"], {
      cwd: process.cwd(),
      stdout: "pipe",
      stderr: "pipe",
    });
    const [stdout, exitCode] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
    return exitCode === 0 ? stdout : null;
  } catch {
    // ENOENT — git binary not found on PATH
    return null;
  }
}

/**
 * Return the set of commit hashes that touch the given pathspec.
 * Runs `git log --format=%H [all branches | branch] -- <path>` to get the full list
 * of hashes matching the path, without loading commit metadata.
 *
 * Used for display-level path filtering: the set is stored in state and used
 * to dim non-matching rows while keeping the full graph topology intact.
 */
export async function getPathMatchingHashes(
  repoPath: string,
  pathspec: string,
  options: { branch?: string; all?: boolean } = {},
  signal?: AbortSignal,
): Promise<Set<string>> {
  const args = ["log", "--format=%H"];

  if (options.all) {
    args.push(...ALL_BRANCH_REVISIONS);
  } else if (options.branch) {
    args.push(options.branch);
  }

  args.push("--", pathspec);

  const { stdout, exitCode } = await runGit(repoPath, args, signal);
  if (exitCode !== 0) return new Set();

  const hashes = new Set<string>();
  for (const line of stdout.trim().split("\n")) {
    const h = line.trim();
    if (h) hashes.add(h);
  }
  return hashes;
}

export async function isGitRepo(path: string): Promise<boolean> {
  const { exitCode } = await runGit(path, ["rev-parse", "--is-inside-work-tree"]);
  return exitCode === 0;
}

/**
 * Fetch from all remotes, pruning deleted remote branches.
 * This is the only git operation in codepulse that updates local remote refs.
 */
export async function fetchRemote(repoPath: string, signal?: AbortSignal): Promise<{ ok: boolean; error?: string }> {
  const { stderr, exitCode } = await runGit(repoPath, ["fetch", "--all", "--prune"], signal);

  if (exitCode !== 0) {
    if (stderr.trim()) debugError("Git", stderr.trim());
    return { ok: false, error: classifyGitFailure(stderr) };
  }
  return { ok: true };
}

/**
 * Fetches some refs of the repository's remote (origin, else the first, as its URL is read): a branch
 * (`refs/heads/x`) into that remote's branch, any other ref (a host's own, like a pull request's) as its commits only.
 * No local branch moves. A name that isn't a valid ref is left out; true when every other one arrived.
 */
export async function fetchRemoteRefs(
  repoPath: string,
  refs: readonly string[],
  signal?: AbortSignal,
): Promise<boolean> {
  // The remote and the refs' names are read side by side. The names come from outside (a host's API): only a valid
  // ref goes into a refspec.
  const [remotes, valid] = await Promise.all([
    getRemoteNames(repoPath, signal),
    Promise.all(refs.map(async ref => (await runGit(repoPath, ["check-ref-format", ref], signal)).exitCode === 0)),
  ]);
  const remote = remotes.has("origin") ? "origin" : [...remotes][0];
  if (!remote) return false;
  const specs = refs
    .filter((_, i) => valid[i])
    .map(ref => {
      const branch = ref.startsWith("refs/heads/") ? ref.slice("refs/heads/".length) : null;
      return branch ? `+${ref}:refs/remotes/${remote}/${branch}` : ref;
    });
  // All in one connection; when that fails, one at a time: one that is gone (a deleted branch) doesn't keep the others
  // out.
  if (specs.length > 1 && (await runGit(repoPath, ["fetch", "--no-tags", remote, ...specs], signal)).exitCode === 0)
    return true;
  let fetched = true;
  for (const spec of specs) {
    if (signal?.aborted) return false;
    const { exitCode, stderr } = await runGit(repoPath, ["fetch", "--no-tags", remote, spec], signal);
    if (exitCode === 0) continue;
    fetched = false;
    if (stderr.trim()) debugError("Git", stderr.trim());
  }
  return fetched;
}

/** Git's first line of an error, without its "error: " or "fatal: ". */
function firstGitLine(detail: string): string {
  const first = detail.split("\n").find(line => line.trim()) ?? "";
  return first.replace(/^(error|fatal): /, "") || "Git refused the fast-forward";
}

/** The branches checked out in any worktree (`refs/heads/x`), or null when Git can't list them. */
async function checkedOutBranches(repoPath: string): Promise<Set<string> | null> {
  const worktrees = await runGit(repoPath, ["worktree", "list", "--porcelain"]);
  if (worktrees.exitCode !== 0) {
    if (worktrees.stderr.trim()) debugError("Git", worktrees.stderr.trim());
    return null;
  }
  return new Set(
    worktrees.stdout
      .split("\n")
      .filter(line => line.startsWith("branch "))
      .map(line => line.slice("branch ".length)),
  );
}

/** The folder the worktrees share (the main `.git`), or null when Git can't say. */
async function gitCommonDir(repoPath: string): Promise<string | null> {
  const common = await runGit(repoPath, ["rev-parse", "--git-common-dir"]);
  if (common.exitCode !== 0) {
    if (common.stderr.trim()) debugError("Git", common.stderr.trim());
    return null;
  }
  return resolve(repoPath, common.stdout.trim());
}

/** For a file or folder that may not be there: `fallback` when it isn't, any other error (unreadable) thrown. */
function ifMissing<T>(fallback: T) {
  return (error: NodeJS.ErrnoException): T => {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return fallback;
    throw error;
  };
}

/**
 * The branches a rebase paused in any worktree will move when it goes on (`refs/heads/x`): the one rebased, and with
 * `--update-refs` the ones in its stack. Its worktree is detached meanwhile, so the worktree list doesn't name them.
 * Null when it can't tell: no common dir, or a rebase's state it can't read.
 */
async function rebasingBranches(commonDir: string | null): Promise<Set<string> | null> {
  if (!commonDir) return null;
  try {
    const linked = await readdir(join(commonDir, "worktrees")).catch(ifMissing<string[]>([]));
    const branches = new Set<string>();
    for (const gitDir of [commonDir, ...linked.map(name => join(commonDir, "worktrees", name))]) {
      // update-refs: each ref to move is a line of its name, then lines of its old and new commit.
      for (const file of ["rebase-merge/head-name", "rebase-apply/head-name", "rebase-merge/update-refs"]) {
        const text = await readFile(join(gitDir, file), "utf-8").catch(ifMissing(""));
        for (const line of text.split("\n")) if (line.startsWith("refs/heads/")) branches.add(line.trim());
      }
    }
    return branches;
  } catch (error) {
    debugError("Git", String(error));
    return null;
  }
}

/**
 * Moves each local branch that is only behind its remote branch up to it, like `git pull --ff-only`, after a fetch.
 * The checked-out branch moves with its files (`git merge --ff-only`), and only while no tracked file has changes.
 * Other branches move with `git update-ref`, unless another worktree has them checked out or a paused rebase will move
 * them. Nothing is merged or rebased, so a branch with commits of its own stays.
 */
export async function fastForwardBranches(repoPath: string): Promise<FastForwardResult> {
  const result: FastForwardResult = { moved: [], skipped: [] };
  const { stdout, stderr, exitCode } = await runGit(repoPath, [
    "for-each-ref",
    `--format=%(HEAD)${RS}%(refname)${RS}%(refname:short)${RS}%(objectname)${RS}%(upstream)${RS}%(upstream:trackshort)`,
    "refs/heads/",
  ]);
  if (exitCode !== 0) {
    if (stderr.trim()) debugError("Git", stderr.trim());
    return { ...result, unlisted: true };
  }
  const branches = stdout
    .split("\n")
    .filter(Boolean)
    .map(line => {
      const [head, ref = "", name = "", sha = "", upstream = "", track = ""] = line.split(RS);
      return { current: head === "*", ref, name, sha, upstream, track };
    })
    .filter(branch => branch.upstream && (branch.track === "<" || branch.track === "<>"));
  if (branches.length === 0) return result;

  const commonDir = await gitCommonDir(repoPath);
  for (const branch of branches) {
    if (branch.track === "<>") {
      result.skipped.push({ branch: branch.name, reason: "diverged" });
      continue;
    }
    // The remote branch is read once: a fetch in another window may have moved it since the list above, even back.
    const target = await runGit(repoPath, ["rev-parse", "--verify", `${branch.upstream}^{commit}`]);
    const to = target.stdout.trim();
    if (target.exitCode !== 0 || !to) {
      const detail = target.stderr.trim();
      if (detail) debugError("Git", detail);
      result.skipped.push({ branch: branch.name, reason: "failed", detail: firstGitLine(detail) });
      continue;
    }
    if (to === branch.sha || (await runGit(repoPath, ["merge-base", "--is-ancestor", to, branch.sha])).exitCode === 0)
      continue;
    if ((await runGit(repoPath, ["merge-base", "--is-ancestor", branch.sha, to])).exitCode !== 0) {
      result.skipped.push({ branch: branch.name, reason: "diverged" });
      continue;
    }
    const count = await runGit(repoPath, ["rev-list", "--count", `${branch.sha}..${to}`]);
    const commits = Number.parseInt(count.stdout.trim(), 10) || 0;
    if (branch.current) {
      const status = await runGit(repoPath, ["status", "--porcelain", "--untracked-files=no"]);
      if (status.exitCode !== 0 || status.stdout.trim()) {
        result.skipped.push({ branch: branch.name, reason: "local-changes" });
        continue;
      }
      // A merge moves whatever is checked out: a switch in another terminal since the list above would move that
      // branch instead. Still this branch, at the commit read, or nothing.
      const [head, at] = await Promise.all([
        runGit(repoPath, ["symbolic-ref", "-q", "HEAD"]),
        runGit(repoPath, ["rev-parse", "--verify", "HEAD"]),
      ]);
      if (head.stdout.trim() !== branch.ref || at.stdout.trim() !== branch.sha) {
        result.skipped.push({ branch: branch.name, reason: "failed", detail: "The checkout changed while it ran" });
        continue;
      }
      // Git overwrites ignored files by default: a file the upstream starts tracking (a local `.env`) must stay.
      // `--no-squash`: `branch.<name>.mergeOptions=--squash` would stage the changes and leave HEAD where it is.
      const merge = await runGit(repoPath, [
        "merge",
        "--ff-only",
        "--no-squash",
        "--no-overwrite-ignore",
        "--quiet",
        to,
      ]);
      if (merge.exitCode !== 0) {
        const detail = merge.stderr.trim();
        if (detail) debugError("Git", detail);
        if (detail.includes("untracked working tree files would be overwritten")) {
          const files = detail
            .split("\n")
            .filter(line => line.startsWith("\t"))
            .map(line => line.trim());
          result.skipped.push({ branch: branch.name, reason: "untracked", files });
          continue;
        }
        result.skipped.push({ branch: branch.name, reason: "failed", detail: firstGitLine(detail) });
        continue;
      }
    } else {
      // Read right before it moves: a worktree may have checked it out while the checks above ran. Without the list,
      // one may have it checked out: moving it would leave that worktree's files behind.
      const [checkedOut, rebasing] = await Promise.all([checkedOutBranches(repoPath), rebasingBranches(commonDir)]);
      if (!checkedOut || !rebasing) {
        result.skipped.push({
          branch: branch.name,
          reason: "failed",
          detail: "Could not check other worktrees. Branch left unchanged.",
        });
        continue;
      }
      if (checkedOut.has(branch.ref)) {
        result.skipped.push({ branch: branch.name, reason: "other-worktree" });
        continue;
      }
      // As `git branch -f` refuses: `git rebase --continue` would fail on the moved branch.
      if (rebasing.has(branch.ref)) {
        result.skipped.push({
          branch: branch.name,
          reason: "failed",
          detail: "A rebase of it is paused. Branch left unchanged.",
        });
        continue;
      }
      // The old value makes it a no-op if the branch moved since it was read.
      const update = await runGit(repoPath, [
        "update-ref",
        "-m",
        "codepulse: fast-forward",
        branch.ref,
        to,
        branch.sha,
      ]);
      if (update.exitCode !== 0) {
        const detail = update.stderr.trim();
        if (detail) debugError("Git", detail);
        result.skipped.push({ branch: branch.name, reason: "failed", detail: firstGitLine(detail) });
        continue;
      }
    }
    result.moved.push({ branch: branch.name, commits });
  }
  return result;
}

/**
 * Get the last fetch time by reading the mtime of FETCH_HEAD.
 * Returns null if the file doesn't exist (never fetched).
 */
export async function getLastFetchTime(repoPath: string): Promise<Date | null> {
  try {
    // The worktree's own Git folder (a linked worktree's is not `.git`), read once for the last few repositories.
    const dirs = await gitFolders(repoPath);
    if (!dirs) return null;
    const file = Bun.file(join(dirs.gitDir, "FETCH_HEAD"));
    const exists = await file.exists();
    if (!exists) return null;

    // Bun.file().lastModified returns a unix timestamp in ms
    return new Date(file.lastModified);
  } catch {
    return null;
  }
}
