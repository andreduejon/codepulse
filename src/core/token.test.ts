import { describe, expect, test } from "bun:test";
import { fixedTokens } from "../testing/tokens";
import { ProviderAuthError } from "./provider-failure";
import {
  EMPTY_VARIABLE,
  missingTokenText,
  refusingToken,
  splitCommand,
  tokenCommandOf,
  tokenCommandRequirements,
  tokenSourceName,
} from "./token";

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

  test("a missing token names its variable, or its command's program, why it gave none and what to do", () => {
    const variable = { tokenEnvVar: "GITHUB_TOKEN" };
    const command = { tokenEnvVar: "GITHUB_TOKEN", tokenFrom: "command" as const, tokenCommand: "gh auth token" };
    expect(tokenSourceName(variable)).toBe("GITHUB_TOKEN");
    expect(tokenSourceName(command)).toBe("gh auth token");
    expect(missingTokenText("GitHub", variable)).toBe("GitHub unavailable. Missing GITHUB_TOKEN.");
    // Set, but to nothing (a password manager's lookup that found none): not a name codepulse refused.
    expect(missingTokenText("GitHub", variable, EMPTY_VARIABLE)).toBe(
      "GitHub unavailable. GITHUB_TOKEN is set but empty.",
    );
    // The program only: the whole command is in the Menu, and a long one would take the banner's lines.
    expect(missingTokenText("GitHub", command)).toBe("GitHub unavailable. No token from gh.");
    expect(missingTokenText("GitHub", command, "not logged in")).toBe(
      "GitHub unavailable. No token from gh: not logged in. Sign in, then Reload.",
    );
    // `codepulse scan` has no Reload: its next run is the retry.
    expect(missingTokenText("Snyk", command, "not logged in", "run the scan again")).toBe(
      "Snyk unavailable. No token from gh: not logged in. Sign in, then run the scan again.",
    );
    expect(missingTokenText("GitHub", { ...command, tokenCommand: "" })).toBe("GitHub unavailable. No token command.");
    // Not installed: signing in wouldn't help.
    expect(missingTokenText("GitHub", command, "not on PATH")).toBe(
      "GitHub unavailable. No token from gh: not on PATH. Install it, or change Token from.",
    );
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
        "GitHub and Sonar use gh to get their tokens.",
        "GitHub and Sonar have no token. Install gh, or change Token from.",
      ],
      [
        "token-command:oc",
        "oc",
        "OpenShift uses oc to get its token.",
        "OpenShift has no token. Install oc, or change Token from.",
      ],
    ]);
    // Still needed names it as what it is: a program.
    expect(needs.map(need => need.noun)).toEqual(["the program gh", "the program oc"]);
    await needs[1]?.check();
    expect(checked).toEqual(["oc"]);
  });
});

describe("a request with a provider's token", () => {
  test("refused, it forgets a command's token and fails as it did; any other failure forgets nothing", async () => {
    const tokens = fixedTokens();
    const settings = { tokenEnvVar: "GITHUB_TOKEN", tokenFrom: "command" as const, tokenCommand: "gh auth token" };
    expect(await refusingToken(tokens, settings, Promise.resolve("log"))).toBe("log");
    const refused = new ProviderAuthError("Token expired");
    await expect(refusingToken(tokens, settings, Promise.reject(refused))).rejects.toBe(refused);
    expect(tokens.refusals).toEqual([settings]);
    await expect(refusingToken(tokens, settings, Promise.reject(new Error("offline")))).rejects.toThrow("offline");
    expect(tokens.refusals).toHaveLength(1);
  });
});
