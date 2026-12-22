import { afterEach, expect, spyOn, test } from "bun:test";
import { chmod, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRoot, createSignal } from "solid-js";
import { gitCli } from "../src/adapters/git/git-cli";
import { fastForwardBranches, runGit } from "../src/adapters/git/repo";
import * as commands from "../src/adapters/git/repo-git";
import type { FastForwardResult } from "../src/core/git/log";
import { removeFolder } from "../src/testing/remove-folder";
import { createAppState } from "../src/tui/context/state";
import { useDataLoader } from "../src/tui/hooks/use-data-loader";

/** Each test runs dozens of Git processes, which start slowly on Windows (over 5 s on its ARM64 runner). */
const GIT_TIMEOUT = 30_000;

const roots: string[] = [];
const disposers: (() => void)[] = [];

afterEach(async () => {
  for (const dispose of disposers.splice(0)) dispose();
  await Promise.all(roots.splice(0).map(root => removeFolder(root)));
});

const git = async (cwd: string, ...args: string[]) => {
  const result = await runGit(cwd, ["-c", "user.name=T", "-c", "user.email=t@example.test", ...args]);
  if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
  return result.stdout.trim();
};

async function commit(cwd: string, subject: string, file = "file.txt") {
  await writeFile(join(cwd, file), `${subject}\n`);
  await git(cwd, "add", ".");
  await git(cwd, "commit", "-m", subject);
}

/**
 * An origin with `main` and `dev`, the clone codepulse shows (on `main`, with `dev` tracking `origin/dev`), and another
 * clone that pushes, like a pull request merged on GitHub.
 */
async function setup() {
  const root = await mkdtemp(join(tmpdir(), "codepulse-ff-"));
  roots.push(root);
  const origin = join(root, "origin.git");
  const local = join(root, "local");
  const other = join(root, "other");
  await git(root, "init", "--bare", "-b", "main", origin);
  await git(root, "clone", origin, other);
  await git(other, "checkout", "-b", "main");
  await commit(other, "initial");
  await git(other, "push", "-u", "origin", "main");
  await git(other, "push", "origin", "main:dev");
  await git(root, "clone", origin, local);
  await git(local, "branch", "--track", "dev", "origin/dev");
  /** Pushes commits from the other clone (each `subject` or `[subject, file]`), then fetches in the local one. */
  const push = async (branch: string, ...commits: (string | [string, string])[]) => {
    await git(other, "checkout", "-B", branch, `origin/${branch}`);
    for (const entry of commits) {
      const [subject, file] = typeof entry === "string" ? [entry, undefined] : entry;
      await commit(other, subject, file);
    }
    await git(other, "push", "origin", branch);
    await git(local, "fetch", "--all", "--prune");
  };
  const head = (branch: string) => git(local, "rev-parse", branch);
  return { root, local, push, head };
}

test(
  "moves the checked-out branch and the other branches that are only behind their remote branch",
  async () => {
    const { local, push, head } = await setup();
    await push("main", "merge pull request 1", "merge pull request 2");
    await push("dev", "dev work");

    expect(await fastForwardBranches(local)).toEqual({
      moved: [
        { branch: "dev", commits: 1 },
        { branch: "main", commits: 2 },
      ],
      skipped: [],
    });
    expect(await head("main")).toBe(await head("origin/main"));
    expect(await head("dev")).toBe(await head("origin/dev"));
    // The checked-out branch's files follow it.
    // Line endings as checked out: Git for Windows writes CRLF (core.autocrlf).
    expect((await readFile(join(local, "file.txt"), "utf-8")).replace(/\r\n/g, "\n")).toBe("merge pull request 2\n");
    expect(await git(local, "status", "--porcelain")).toBe("");
  },
  GIT_TIMEOUT,
);

test(
  "moves the checked-out branch when its merge options say --squash, and stages nothing",
  async () => {
    const { local, push, head } = await setup();
    await git(local, "config", "branch.main.mergeOptions", "--squash");
    await push("main", "merged");

    expect((await fastForwardBranches(local)).moved).toEqual([{ branch: "main", commits: 1 }]);
    expect(await head("main")).toBe(await head("origin/main"));
    expect(await git(local, "status", "--porcelain")).toBe("");
  },
  GIT_TIMEOUT,
);

test(
  "nothing to do when every branch is up to date or only ahead",
  async () => {
    const { local } = await setup();
    await commit(local, "not pushed yet");
    expect(await fastForwardBranches(local)).toEqual({ moved: [], skipped: [] });
  },
  GIT_TIMEOUT,
);

test(
  "leaves the checked-out branch alone while the working tree has changes",
  async () => {
    const { local, push, head } = await setup();
    await push("main", "merged");
    const before = await head("main");
    await writeFile(join(local, "file.txt"), "editing\n");

    expect(await fastForwardBranches(local)).toEqual({
      moved: [],
      skipped: [{ branch: "main", reason: "local-changes" }],
    });
    expect(await head("main")).toBe(before);
    expect(await readFile(join(local, "file.txt"), "utf-8")).toBe("editing\n");
  },
  GIT_TIMEOUT,
);

test(
  "an untracked file alone does not stop it, unless Git would overwrite it",
  async () => {
    const { local, push, head } = await setup();
    await push("main", "merged");
    await writeFile(join(local, "notes.txt"), "mine\n");
    expect((await fastForwardBranches(local)).moved).toEqual([{ branch: "main", commits: 1 }]);
    expect(await readFile(join(local, "notes.txt"), "utf-8")).toBe("mine\n");

    await push("main", ["adds new.txt", "new.txt"]);
    await writeFile(join(local, "new.txt"), "local copy\n");
    const before = await head("main");
    const result = await fastForwardBranches(local);
    expect(result.moved).toEqual([]);
    expect(result.skipped).toEqual([{ branch: "main", reason: "untracked", files: ["new.txt"] }]);
    expect(await head("main")).toBe(before);
    expect(await readFile(join(local, "new.txt"), "utf-8")).toBe("local copy\n");
  },
  GIT_TIMEOUT,
);

test(
  "an ignored local file the remote starts tracking is never overwritten: main stays, and the message names it",
  async () => {
    const { root, local, head } = await setup();
    const other = join(root, "other");
    // origin ignores .env; the local clone has one with its own secrets.
    await git(other, "checkout", "-B", "main", "origin/main");
    await writeFile(join(other, ".gitignore"), ".env\n");
    await git(other, "add", ".gitignore");
    await git(other, "commit", "-m", "ignore .env");
    await git(other, "push", "origin", "main");
    await git(local, "pull", "--ff-only", "-q");
    await writeFile(join(local, ".env"), "SECRET=local\n");
    const before = await head("main");
    // Then someone commits a .env anyway (git add -f).
    await writeFile(join(other, ".env"), "SECRET=example\n");
    await git(other, "add", "-f", ".env");
    await git(other, "commit", "-m", "track .env");
    await git(other, "push", "origin", "main");
    await git(local, "fetch", "-q");

    const result = await fastForwardBranches(local);
    expect(result.moved).toEqual([]);
    expect(result.skipped).toEqual([{ branch: "main", reason: "untracked", files: [".env"] }]);
    expect(await head("main")).toBe(before);
    expect(await readFile(join(local, ".env"), "utf-8")).toBe("SECRET=local\n");
  },
  GIT_TIMEOUT,
);

test(
  "never moves a branch with commits of its own, or one checked out in another worktree",
  async () => {
    const { root, local, push, head } = await setup();
    await commit(local, "local only");
    await push("main", "merged");
    await push("dev", "dev work");
    const devBefore = await head("dev");
    await git(local, "worktree", "add", join(root, "dev-worktree"), "dev");
    const mainBefore = await head("main");

    expect(await fastForwardBranches(local)).toEqual({
      moved: [],
      skipped: [
        { branch: "dev", reason: "other-worktree" },
        { branch: "main", reason: "diverged" },
      ],
    });
    expect(await head("main")).toBe(mainBefore);
    expect(await head("dev")).toBe(devBefore);
  },
  GIT_TIMEOUT,
);

/** Runs `git rebase --continue` after the conflict in file.txt, as someone would. */
async function continueRebase(cwd: string) {
  await writeFile(join(cwd, "file.txt"), "resolved\n");
  await git(cwd, "add", "file.txt");
  return Bun.spawnSync(["git", "rebase", "--continue"], {
    cwd,
    env: { ...process.env, GIT_EDITOR: "true", GIT_COMMITTER_NAME: "T", GIT_COMMITTER_EMAIL: "t@example.test" },
  });
}

test.each([
  ["this worktree", false],
  ["a linked worktree", true],
])(
  "never moves a branch a rebase paused in %s will move back to: `git rebase --continue` must still work",
  async (_, linked) => {
    const { root, local, push, head } = await setup();
    const other = join(root, "other");
    await commit(local, "mine");
    await git(local, "push", "-q", "origin", "main");
    await git(other, "fetch", "-q");
    await push("dev", "dev work");
    await push("main", ["merged", "merged.txt"]);
    let rebasing = local;
    if (linked) {
      await git(local, "switch", "-q", "dev");
      rebasing = join(root, "main-worktree");
      await git(local, "worktree", "add", "-q", rebasing, "main");
    }
    // main's own commit meets dev's change to the same file: the rebase stops, main is behind origin/main meanwhile.
    expect((await runGit(rebasing, ["rebase", "origin/dev"])).exitCode).not.toBe(0);
    const before = await head("main");

    const result = await fastForwardBranches(local);
    expect(result.skipped).toEqual([
      { branch: "main", reason: "failed", detail: "A rebase of it is paused. Branch left unchanged." },
    ]);
    expect(await head("main")).toBe(before);
    const resumed = await continueRebase(rebasing);
    expect(resumed.stderr.toString()).not.toContain("cannot lock ref");
    expect(resumed.exitCode).toBe(0);
  },
  GIT_TIMEOUT,
);

test(
  "never moves a branch lower in a stack a paused `git rebase --update-refs` will move",
  async () => {
    const { root, local, push, head } = await setup();
    await git(join(root, "other"), "push", "-q", "origin", "main:lower");
    await push("lower", "lower 1");
    await git(local, "branch", "--track", "lower", "origin/lower");
    await git(local, "switch", "-q", "-c", "upper", "lower");
    await commit(local, "upper 1", "upper.txt");
    await push("lower", ["lower 2", "lower.txt"]);
    await push("main", "merged");
    // lower 1 meets main's change to the same file: the rebase stops with lower in its update-refs.
    expect((await runGit(local, ["rebase", "--update-refs", "origin/main"])).exitCode).not.toBe(0);
    const before = await head("lower");

    expect(await fastForwardBranches(local)).toEqual({
      moved: [{ branch: "main", commits: 1 }],
      skipped: [{ branch: "lower", reason: "failed", detail: "A rebase of it is paused. Branch left unchanged." }],
    });
    expect(await head("lower")).toBe(before);
    const resumed = await continueRebase(local);
    expect(resumed.stderr.toString()).not.toContain("cannot lock ref");
    expect(resumed.exitCode).toBe(0);
  },
  GIT_TIMEOUT,
);

test.skipIf(process.platform === "win32" || process.getuid?.() === 0)(
  "leaves a branch alone when it can't read a paused rebase's state",
  async () => {
    const { root, local, push, head } = await setup();
    const other = join(root, "other");
    await commit(local, "mine");
    await git(local, "push", "-q", "origin", "main");
    await git(other, "fetch", "-q");
    await push("dev", "dev work");
    await push("main", ["merged", "merged.txt"]);
    expect((await runGit(local, ["rebase", "origin/dev"])).exitCode).not.toBe(0);
    const headName = join(local, ".git", "rebase-merge", "head-name");
    await chmod(headName, 0o000);
    const before = await head("main");

    const result = await fastForwardBranches(local);
    await chmod(headName, 0o644);
    const unchecked = { reason: "failed", detail: "Could not check other worktrees. Branch left unchanged." } as const;
    expect(result).toEqual({
      moved: [],
      skipped: [
        { branch: "dev", ...unchecked },
        { branch: "main", ...unchecked },
      ],
    });
    expect(await head("main")).toBe(before);
  },
  GIT_TIMEOUT,
);

test(
  "never moves a branch backwards when its remote branch goes back while the others move (a fetch in another window)",
  async () => {
    const { root, local, push, head } = await setup();
    const other = join(root, "other");
    await git(other, "push", "origin", "main:alpha");
    await git(local, "fetch", "-q");
    await git(local, "branch", "--track", "alpha", "origin/alpha");
    await push("dev", "dev 1");
    await git(local, "branch", "-f", "dev", "origin/dev");
    const devBefore = await head("dev");
    await push("alpha", ["alpha work", "alpha.txt"]);
    await push("dev", "dev 2");
    // After codepulse moves alpha (the first branch), origin/dev goes back to before dev 1, as a forced fetch would.
    const initial = await head("main");
    const hooks = join(root, "hooks");
    await mkdir(hooks);
    await writeFile(
      join(hooks, "reference-transaction"),
      [
        "#!/bin/sh",
        '[ "$1" = committed ] || exit 0',
        'marker="$(git rev-parse --git-dir)/moved-back"',
        '[ -f "$marker" ] && exit 0',
        ': > "$marker"',
        `git update-ref refs/remotes/origin/dev ${initial}`,
        "",
      ].join("\n"),
      { mode: 0o755 },
    );
    await git(local, "config", "core.hooksPath", hooks);

    expect(await fastForwardBranches(local)).toEqual({ moved: [{ branch: "alpha", commits: 1 }], skipped: [] });
    expect(await head("origin/dev")).toBe(initial);
    expect(await head("dev")).toBe(devBefore);
  },
  GIT_TIMEOUT,
);

/** The data loader on the local clone, with Auto fast-forward set to `fastForward`. */
function mount(repoPath: string, fastForward: boolean) {
  return createRoot(dispose => {
    disposers.push(dispose);
    const { state, actions } = createAppState(50, 0, 0);
    const reports: { result: FastForwardResult; explicit: boolean }[] = [];
    const [enabled, setEnabled] = createSignal(fastForward);
    const loader = useDataLoader({
      repoPath: () => repoPath,
      git: gitCli(),
      state,
      actions,
      autoFastForward: enabled,
      onFastForward: (result, explicit) => reports.push({ result, explicit }),
    });
    return { state, loader, reports, setEnabled };
  });
}

test(
  "f only fetches unless Auto fast-forward is on; ctrl+f always fast-forwards and reports it",
  async () => {
    const { local, push, head } = await setup();
    const app = mount(local, false);
    await push("main", "merged on GitHub");
    // push() fetched already: origin/main goes back, so the fetch below is what brings the merge.
    await git(local, "update-ref", "refs/remotes/origin/main", "HEAD");
    const before = await head("main");

    // f: fetches, and main stays (codepulse doesn't change the repository unless asked).
    await app.loader.handleFetch();
    expect(await head("origin/main")).not.toBe(before);
    expect(await head("main")).toBe(before);
    expect(app.reports).toEqual([]);

    // ctrl+f: main follows, the graph shows the merge, and it says so.
    await app.loader.handleFetch("pull");
    expect(await head("main")).toBe(await head("origin/main"));
    expect(app.state.commits()[0]?.subject).toBe("merged on GitHub");
    expect(app.reports).toEqual([{ result: { moved: [{ branch: "main", commits: 1 }], skipped: [] }, explicit: true }]);

    // With the setting on, f fast-forwards too, as Auto fetch does.
    app.setEnabled(true);
    await push("main", "merged again");
    await git(local, "update-ref", "refs/remotes/origin/main", "main");
    await app.loader.handleFetch();
    expect(await head("main")).toBe(await head("origin/main"));
    expect(app.reports.at(-1)).toEqual({
      result: { moved: [{ branch: "main", commits: 1 }], skipped: [] },
      explicit: false,
    });
  },
  GIT_TIMEOUT,
);

test(
  "a branch switched to in another terminal while it runs is not moved in place of the checked-out one",
  async () => {
    const { local, push, head } = await setup();
    await push("main", "merge pull request 1");
    await git(local, "branch", "other");
    const before = { main: await head("main"), other: await head("other") };
    const run = commands.runGit;
    // Right after the clean-status check, someone switches branch.
    const spy = spyOn(commands, "runGit").mockImplementation(async (...args) => {
      const result = await run(...args);
      if (args[1][0] === "status") await run(local, ["switch", "-q", "other"]);
      return result;
    });
    try {
      const result = await fastForwardBranches(local);
      expect(result.moved).toEqual([]);
      expect(result.skipped).toEqual([
        { branch: "main", reason: "failed", detail: "The checkout changed while it ran" },
      ]);
    } finally {
      spy.mockRestore();
    }
    expect({ main: await head("main"), other: await head("other") }).toEqual(before);
  },
  GIT_TIMEOUT,
);

test(
  "a branch another worktree checks out while it runs is left alone: the worktrees are read again before it moves",
  async () => {
    const { root, local, push, head } = await setup();
    await push("dev", "dev work");
    const devBefore = await head("dev");
    const run = commands.runGit;
    // Right after the commits to move are counted, another terminal checks dev out in a worktree.
    const spy = spyOn(commands, "runGit").mockImplementation(async (...args) => {
      const result = await run(...args);
      if (args[1][0] === "rev-list") await run(local, ["worktree", "add", "-q", join(root, "dev-worktree"), "dev"]);
      return result;
    });
    try {
      expect(await fastForwardBranches(local)).toEqual({
        moved: [],
        skipped: [{ branch: "dev", reason: "other-worktree" }],
      });
    } finally {
      spy.mockRestore();
    }
    expect(await head("dev")).toBe(devBefore);
  },
  GIT_TIMEOUT,
);

test(
  "says so when Git can't list the local branches (it timed out), instead of reporting them up to date",
  async () => {
    const { local, push, head } = await setup();
    await push("main", "merged");
    const before = await head("main");
    const run = commands.runGit;
    const spy = spyOn(commands, "runGit").mockImplementation(async (...args) =>
      args[1][0] === "for-each-ref"
        ? { stdout: "", stderr: "git for-each-ref timed out after 60 s", exitCode: 124 }
        : run(...args),
    );
    try {
      expect(await fastForwardBranches(local)).toEqual({ moved: [], skipped: [], unlisted: true });
    } finally {
      spy.mockRestore();
    }
    expect(await head("main")).toBe(before);
  },
  GIT_TIMEOUT,
);

test(
  "leaves the other branches alone when Git can't list the worktrees: one may have them checked out",
  async () => {
    const { local, push, head } = await setup();
    await push("main", "merged");
    await push("dev", "dev work");
    const devBefore = await head("dev");
    const run = commands.runGit;
    const spy = spyOn(commands, "runGit").mockImplementation(async (...args) =>
      args[1][0] === "worktree" ? { stdout: "", stderr: "fatal: worktree list failed", exitCode: 1 } : run(...args),
    );
    try {
      expect(await fastForwardBranches(local)).toEqual({
        moved: [{ branch: "main", commits: 1 }],
        skipped: [
          { branch: "dev", reason: "failed", detail: "Could not check other worktrees. Branch left unchanged." },
        ],
      });
    } finally {
      spy.mockRestore();
    }
    expect(await head("dev")).toBe(devBefore);
  },
  GIT_TIMEOUT,
);
