import { expect, test } from "bun:test";
import { gitProblem, type Requirement, shownRequirements } from "./requirements";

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

test("of tools doing the same job, one found is enough: the others missing are left out, none found shows each", () => {
  const need = (id: string, oneOf?: string): Requirement => ({
    id,
    label: id,
    neededFor: "",
    missing: "",
    ...(oneOf ? { oneOf } : {}),
    check: async () => ({ found: true, version: null }),
  });
  const list = [need("java"), need("pnpm", "node-package"), need("npm", "node-package")];
  const found = (version: boolean) => ({ found: version, version: null });
  const ids = (checks: [string, boolean][]) =>
    shownRequirements(list, new Map(checks.map(([id, ok]) => [id, found(ok)]))).map(n => n.id);
  expect(
    ids([
      ["pnpm", true],
      ["npm", false],
      ["java", false],
    ]),
  ).toEqual(["java", "pnpm"]);
  expect(
    ids([
      ["pnpm", false],
      ["npm", false],
    ]),
  ).toEqual(["java", "pnpm", "npm"]);
  expect(ids([])).toEqual(["java", "pnpm", "npm"]);
});
