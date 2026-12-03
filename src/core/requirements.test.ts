import { expect, test } from "bun:test";
import { gitProblem } from "./requirements";

test("codepulse starts with Git 2.17 or newer: without Git, or with an older one, it says which, and the fix", () => {
  expect(gitProblem(null)).toBe("Git is not installed or not on PATH.\nInstall Git, or add it to PATH.");
  // RHEL 7's Git: its branch list can't read the upstream codepulse asks for. Its whole version, as Git prints it.
  expect(gitProblem("git version 1.8.3.1\n")).toBe(
    "codepulse needs Git 2.17 or newer.\nThis machine has Git 1.8.3.1.\nUpdate Git, or put a newer one first on PATH.",
  );
  // A scan removes its worktree with `git worktree remove`, new in 2.17.
  expect(gitProblem("git version 2.16.6")).toContain("This machine has Git 2.16.6.");
  expect(gitProblem("git version 2.13.7")).toContain("codepulse needs Git 2.17 or newer.");
  for (const fine of ["git version 2.17.0", "git version 2.39.5 (Apple Git-154)", "git version 2.47.1.windows.2"])
    expect(gitProblem(fine)).toBeNull();
  expect(gitProblem("git version 3.0.0")).toBeNull();
  // A version it can't read: let Git try.
  expect(gitProblem("something else")).toBeNull();
});
