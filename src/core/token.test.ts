import { describe, expect, test } from "bun:test";
import { missingTokenText, splitCommand, tokenCommandOf, tokenCommandRequirements, tokenSourceName } from "./token";

describe("a token from a command", () => {
  test("a command is a program and its arguments: quotes keep spaces, nothing else is special", () => {
    expect(splitCommand("gh auth token")).toEqual(["gh", "auth", "token"]);
    expect(splitCommand("  oc   whoami  --show-token ")).toEqual(["oc", "whoami", "--show-token"]);
    expect(splitCommand(`vault read -field="my token" 'secret/ci tokens'`)).toEqual([
      "vault",
      "read",
      "-field=my token",
      "secret/ci tokens",
    ]);
    expect(splitCommand('get ""')).toEqual(["get", ""]);
    // No shell: a pipe or a variable is only an argument.
    expect(splitCommand("echo $TOKEN | tr")).toEqual(["echo", "$TOKEN", "|", "tr"]);
    expect(splitCommand("")).toBeNull();
    expect(splitCommand("   ")).toBeNull();
    expect(splitCommand('gh "auth token')).toBeNull();
    expect(splitCommand('"" auth')).toBeNull();
  });

  test("only Token from command runs one, and only one entered", () => {
    expect(tokenCommandOf({ tokenEnvVar: "GITHUB_TOKEN" })).toBeNull();
    expect(tokenCommandOf({ tokenEnvVar: "GITHUB_TOKEN", tokenCommand: "gh auth token" })).toBeNull();
    expect(tokenCommandOf({ tokenEnvVar: "GITHUB_TOKEN", tokenFrom: "command", tokenCommand: " gh auth token " })).toBe(
      "gh auth token",
    );
    expect(tokenCommandOf({ tokenEnvVar: "GITHUB_TOKEN", tokenFrom: "command", tokenCommand: " " })).toBeNull();
  });

  test("a missing token names its variable, or its command and why it gave none", () => {
    const variable = { tokenEnvVar: "GITHUB_TOKEN" };
    const command = { tokenEnvVar: "GITHUB_TOKEN", tokenFrom: "command" as const, tokenCommand: "gh auth token" };
    expect(tokenSourceName(variable)).toBe("GITHUB_TOKEN");
    expect(tokenSourceName(command)).toBe("gh auth token");
    expect(missingTokenText("GitHub", variable)).toBe("GitHub unavailable. Missing GITHUB_TOKEN.");
    expect(missingTokenText("GitHub", command)).toBe("GitHub unavailable. No token from gh auth token.");
    expect(missingTokenText("GitHub", command, "not logged in")).toBe(
      "GitHub unavailable. No token from gh auth token: not logged in.",
    );
    expect(missingTokenText("GitHub", { ...command, tokenCommand: "" })).toBe("GitHub unavailable. No token command.");
  });
});

describe("what token commands need", () => {
  test("each program once, naming the providers that take their token from it", async () => {
    const checked: string[] = [];
    const needs = tokenCommandRequirements(
      [
        { provider: "GitHub", command: "gh auth token" },
        { provider: "Sonar", command: '"gh" api token' },
        { provider: "OpenShift", command: "oc whoami --show-token" },
        { provider: "Jenkins", command: 'broken "quote' },
      ],
      async program => {
        checked.push(program);
        return { found: true, version: program };
      },
    );
    expect(needs.map(need => [need.id, need.label, need.neededFor, need.missing])).toEqual([
      [
        "token-command:gh",
        "gh",
        "GitHub and Sonar need gh to get their tokens.",
        "Without gh, GitHub and Sonar have no token. Install gh, or change Token from.",
      ],
      [
        "token-command:oc",
        "oc",
        "OpenShift needs oc to get its token.",
        "Without oc, OpenShift has no token. Install oc, or change Token from.",
      ],
    ]);
    await needs[1]?.check();
    expect(checked).toEqual(["oc"]);
  });
});
