import { expect, test } from "bun:test";
import { gitProblem, toolVersion } from "./requirements";

test("a tool's version, from what its --version prints", () => {
  expect(toolVersion("snyk", "1.1303.2\n")).toBe("snyk 1.1303.2");
  expect(toolVersion("java", 'openjdk version "21.0.5" 2024-10-15\nOpenJDK Runtime Environment')).toBe("java 21.0.5");
  expect(toolVersion("java", 'java version "1.8.0_402"')).toBe("java 1.8.0_402");
  expect(toolVersion("maven", "Apache Maven 3.9.9 (8e8579a9e76f7d015ee5ec7bfcdc97d260186937)\nMaven home: /opt")).toBe(
    "maven 3.9.9",
  );
  expect(toolVersion("gradle", "\n------------------------------------------------------------\nGradle 8.10.2\n")).toBe(
    "gradle 8.10.2",
  );
  expect(toolVersion("bun", "1.4.5\n")).toBe("bun 1.4.5");
  expect(toolVersion("go", "go version go1.23.1 darwin/arm64")).toBe("go 1.23.1");
  expect(toolVersion("npm", "11.4.2")).toBe("npm 11.4.2");
  expect(toolVersion("pnpm", "10.12.1")).toBe("pnpm 10.12.1");
  // Nothing that reads as a version: the tool's name alone (it ran).
  expect(toolVersion("snyk", "")).toBe("snyk");
});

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
