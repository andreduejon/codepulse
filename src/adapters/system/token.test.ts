import { describe, expect, test } from "bun:test";
import type { TokenSettings } from "../../core/token";
import { type CommandToken, runTokenCommand, tokenStore } from "./token";

/** Bun itself, as a command any machine running the tests has: `"<bun>" -e "<script>"`. */
const bun = (script: string) => `"${process.execPath}" -e "${script}"`;
const command = (tokenCommand: string): TokenSettings => ({
  tokenEnvVar: "UNUSED",
  tokenFrom: "command",
  tokenCommand,
});

describe("a token command", () => {
  test("its token is the first line it prints, trimmed", async () => {
    expect(await runTokenCommand(bun("console.log('');console.log('  gho_abc  ');console.log('other')"))).toEqual({
      token: "gho_abc",
    });
  });

  test("one that fails says why: its first error line, nothing printed, not found", async () => {
    expect(await runTokenCommand(bun("console.error('not logged in.');process.exit(1)"))).toEqual({
      failure: "not logged in",
    });
    expect(await runTokenCommand(bun("process.exit(3)"))).toEqual({ failure: "it ended with 3" });
    // What it printed may be the token: a failure never shows it.
    expect(await runTokenCommand(bun("console.log('gho_secret');process.exit(1)"))).toEqual({
      failure: "it ended with 1",
    });
    expect(await runTokenCommand(bun("1"))).toEqual({ failure: "it printed nothing" });
    expect(await runTokenCommand("codepulse-no-such-tool auth token")).toEqual({
      failure: "codepulse-no-such-tool not found",
    });
    expect(await runTokenCommand('gh "auth')).toEqual({ failure: "it can't be read: a quote is left open" });
  });
});

describe("the token store", () => {
  test("a variable is read each time; a command runs once for everyone asking, until its token is refused", async () => {
    const env: Record<string, string> = {};
    const runs: string[] = [];
    let answer: CommandToken = { token: "first" };
    const tokens = tokenStore(
      async run => {
        runs.push(run);
        return answer;
      },
      () => env,
    );
    const variable: TokenSettings = { tokenEnvVar: "GITHUB_TOKEN" };
    expect(tokens.isSet(variable)).toBe(false);
    expect(await tokens.get(variable)).toBeNull();
    env.GITHUB_TOKEN = " ghp_x ";
    expect(tokens.isSet(variable)).toBe(true);
    expect(await tokens.get(variable)).toBe("ghp_x");

    const gh = command(" gh auth token ");
    expect(tokens.isSet(gh)).toBe(true);
    expect(runs).toEqual([]);
    expect(await Promise.all([tokens.get(gh), tokens.get(command("gh auth token"))])).toEqual(["first", "first"]);
    expect(runs).toEqual(["gh auth token"]);
    answer = { token: "second" };
    expect(await tokens.get(gh)).toBe("first");
    tokens.refused(gh);
    expect(await tokens.get(gh)).toBe("second");
    expect(runs).toHaveLength(2);
  });

  test("a command that gives no token says why, and runs again when asked again", async () => {
    let answer: CommandToken = { failure: "not logged in" };
    let runs = 0;
    const tokens = tokenStore(async () => {
      runs++;
      return answer;
    });
    const gh = command("gh auth token");
    expect(await tokens.get(gh)).toBeNull();
    expect(tokens.failure(gh)).toBe("not logged in");
    // Still set up: signed in since, the next fetch has its token.
    expect(tokens.isSet(gh)).toBe(true);
    answer = { token: "gho_new" };
    expect(await tokens.get(gh)).toBe("gho_new");
    expect(tokens.failure(gh)).toBeNull();
    expect(runs).toBe(2);
    // Token from command, none entered: not set up, nothing runs.
    expect(tokens.isSet(command(" "))).toBe(false);
    expect(await tokens.get(command(" "))).toBeNull();
    expect(runs).toBe(2);
  });
});
