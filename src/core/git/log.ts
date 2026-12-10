import { DEFAULT_MAX_COUNT } from "../settings/config";
import type { Branch, Commit, FileChange, RefInfo, TagInfo } from "./types";

/** ASCII Record Separator — safe delimiter that cannot appear in commit fields. */
export const RS = "\x1e";

export const GIT_LOG_FORMAT = `%H${RS}%h${RS}%P${RS}%D${RS}%s${RS}%an${RS}%ae${RS}%aI${RS}%cn${RS}%ce${RS}%cI`;

/**
 * @internal Exported for testing. Parse a git ref decoration string into structured RefInfo[]. codepulse asks Git for
 * full decorations (`--decorate=full`), so a local branch named `origin/x` (`refs/heads/origin/x`) stays local beside a
 * remote called origin. A short decoration falls back to the remote names.
 */
export function parseRefs(refString: string, remoteNames: ReadonlySet<string> = new Set()): RefInfo[] {
  if (!refString.trim()) return [];
  // Git puts ", " between refs; a ref name may hold a comma but never a space.
  return refString.split(", ").map(rawRef => {
    const trimmed = rawRef.trim();
    let isCurrent = false;
    let ref = trimmed;
    if (trimmed.startsWith("HEAD -> ")) {
      ref = trimmed.slice("HEAD -> ".length);
      isCurrent = true;
    }
    if (ref === "HEAD") {
      return { name: "HEAD", type: "head" as const, isCurrent: true };
    }
    if (ref.startsWith("tag: ")) {
      const tag = ref.slice("tag: ".length);
      return {
        name: tag.startsWith("refs/tags/") ? tag.slice("refs/tags/".length) : tag,
        type: "tag" as const,
        isCurrent: false,
      };
    }
    if (ref === "refs/stash" || ref.startsWith("stash@{")) {
      return { name: ref, type: "stash" as const, isCurrent: false };
    }
    if (ref.startsWith("refs/heads/")) {
      return { name: ref.slice("refs/heads/".length), type: "branch" as const, isCurrent };
    }
    if (ref.startsWith("refs/remotes/")) {
      return { name: ref.slice("refs/remotes/".length), type: "remote" as const, isCurrent: false };
    }
    if (ref.includes("/")) {
      for (const r of remoteNames) {
        if (ref.startsWith(`${r}/`)) return { name: ref, type: "remote" as const, isCurrent: false };
      }
    }
    return { name: ref, type: "branch" as const, isCurrent };
  });
}

export function parseCommitLine(line: string, remoteNames: ReadonlySet<string> = new Set()): Commit | null {
  const parts = line.split(RS);
  if (parts.length < 11) return null;

  const [
    hash,
    shortHash,
    parentsStr,
    refsStr,
    subject,
    author,
    authorEmail,
    authorDate,
    committer,
    committerEmail,
    commitDate,
  ] = parts;
  const parents = parentsStr.trim() ? parentsStr.trim().split(" ") : [];
  const refs = parseRefs(refsStr, remoteNames);

  return {
    hash,
    shortHash,
    parents,
    subject,
    body: "",
    author,
    authorEmail,
    authorDate,
    committer,
    committerEmail,
    commitDate,
    refs,
  };
}

/**
 * "All branches": local and remote branches, tags, and HEAD (also detached). Tool-private refs such as T3
 * checkpoints (`refs/t3/`) or `git maintenance` prefetches (`refs/prefetch/`) stay out, like in Git's own
 * decorations, and so do stash internals. `--ignore-missing` keeps an unborn HEAD from failing the log.
 */
export const ALL_BRANCH_REVISIONS = ["--branches", "--remotes", "--tags", "--ignore-missing", "HEAD"];

export function buildCommitLogArgs(options: {
  maxCount?: number;
  skip?: number;
  branch?: string;
  all?: boolean;
}): string[] {
  const args = [
    "log",
    "--topo-order",
    "--decorate=full",
    `--format=${GIT_LOG_FORMAT}`,
    `--max-count=${options.maxCount ?? DEFAULT_MAX_COUNT}`,
  ];

  if (options.skip && options.skip > 0) {
    args.push(`--skip=${options.skip}`);
  }

  if (options.all) {
    // Stash entries are injected separately via getStashList(); "--" keeps a file named HEAD from being a path.
    args.push(...ALL_BRANCH_REVISIONS, "--");
  } else if (options.branch) {
    // Place branch before "--" so git treats it as a revision, not a path.
    // The "--" prevents ambiguity if a file exists with the same name as the branch.
    args.push(options.branch, "--");
  }

  return args;
}

export function currentBranchOf(branches: readonly Branch[]): string {
  const current = branches.find(branch => branch.isCurrent && !branch.isRemote);
  if (!current) return "";
  return current.name.startsWith("(") && current.name.includes(" ") ? "HEAD" : current.name;
}

export function parseTrackInfo(track: string): {
  ahead?: number;
  behind?: number;
} {
  if (!track.trim()) return {};
  const result: { ahead?: number; behind?: number } = {};
  const aheadMatch = track.match(/ahead (\d+)/);
  if (aheadMatch) result.ahead = parseInt(aheadMatch[1], 10);
  const behindMatch = track.match(/behind (\d+)/);
  if (behindMatch) result.behind = parseInt(behindMatch[1], 10);
  return result;
}

export function parseTagLine(line: string): TagInfo | null {
  const parts = line.split(RS);
  if (parts.length < 5) return null;

  const [refname, objecttype, taggername, taggerdate, contents] = parts;
  const name = refname.replace(/^refs\/tags\//, "");
  if (!name) return null;

  // objecttype is "commit" for lightweight tags, "tag" for annotated tags
  if (objecttype === "tag") {
    return {
      name,
      type: "annotated",
      message: contents.trim() || undefined,
      tagger: taggername.trim() || undefined,
      taggerDate: taggerdate.trim() || undefined,
    };
  }

  return { name, type: "lightweight" };
}

export const STASH_FORMAT = `%H${RS}%h${RS}%P${RS}%gd${RS}%s${RS}%an${RS}%ae${RS}%aI${RS}%cn${RS}%ce${RS}%cI`;

export function parseStashEntry(line: string): Commit | null {
  const parts = line.split(RS);
  if (parts.length < 11) return null;

  const [
    hash,
    shortHash,
    parentsStr,
    stashRef,
    subject,
    author,
    authorEmail,
    authorDate,
    committer,
    committerEmail,
    commitDate,
  ] = parts;
  if (!hash?.trim()) return null;

  // Stash commits have 2-3 parents: [0]=HEAD, [1]=index, [2]=untracked (optional).
  // For graph placement we only use parents[0] (the commit the stash was based on).
  const allParents = parentsStr.trim() ? parentsStr.trim().split(" ") : [];
  const graphParent = allParents[0];
  if (!graphParent) return null;

  // Use just the first parent for graph topology — we want a single line to the base commit
  const parents = [graphParent];

  // Use the stash ref (e.g. "stash@{0}") as the label for display in the detail panel
  const label = stashRef || "stash";

  return {
    hash,
    shortHash,
    parents,
    subject,
    body: "",
    author,
    authorEmail,
    authorDate,
    committer,
    committerEmail,
    commitDate,
    refs: [{ name: label, type: "stash" as const, isCurrent: false }],
  };
}

export type FastForwardSkip =
  | { branch: string; reason: "local-changes" }
  | { branch: string; reason: "diverged" }
  | { branch: string; reason: "other-worktree" }
  /** It's checked out, and the commits bring files that are untracked here: Git won't overwrite them. */
  | { branch: string; reason: "untracked"; files: string[] }
  /** Git refused (an untracked file in the way, a hook); `detail` is Git's first line. */
  | { branch: string; reason: "failed"; detail: string };

export interface FastForwardResult {
  moved: { branch: string; commits: number }[];
  skipped: FastForwardSkip[];
}

export function resolveRenamePath(rawPath: string): string {
  const braceOpen = rawPath.indexOf("{");
  if (braceOpen === -1) return rawPath;
  const braceClose = rawPath.indexOf("}", braceOpen);
  if (braceClose === -1) return rawPath;
  const arrow = rawPath.indexOf(" => ", braceOpen);
  if (arrow === -1 || arrow > braceClose) return rawPath;

  const prefix = rawPath.slice(0, braceOpen);
  const newPart = rawPath.slice(arrow + 4, braceClose);
  const suffix = rawPath.slice(braceClose + 1);

  // Combine and clean up double/trailing slashes from empty parts
  const result = prefix + newPart + suffix;
  return result.replace(/\/\//g, "/").replace(/^\/|\/$/g, "");
}

export function parseNumstatOutput(stdout: string): FileChange[] {
  const files: FileChange[] = [];
  for (const line of stdout.split("\n")) {
    if (!line?.includes("\t")) continue;
    const [additions, deletions, ...pathParts] = line.split("\t");
    const rawPath = pathParts.join("\t");
    if (!rawPath) continue;
    files.push({
      path: resolveRenamePath(rawPath),
      additions: additions === "-" ? 0 : parseInt(additions, 10),
      deletions: deletions === "-" ? 0 : parseInt(deletions, 10),
      status: "M", // numstat alone doesn't provide status — default to Modified
    });
  }
  return files;
}
