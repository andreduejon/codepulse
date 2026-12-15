import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EMPTY_VARIABLE, type TokenSettings } from "../../core/token";
import { removeFolder } from "../../testing/remove-folder";
import { waitFor } from "../../testing/wait";
import { type CommandToken, locateTokenProgram, runTokenCommand, tokenStore, withoutSecrets } from "./token";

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

  test("one that fails says why: its first error line, nothing printed, not on PATH", async () => {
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
      failure: "not on PATH",
    });
    expect(await runTokenCommand('gh "auth')).toEqual({ failure: "it can't be read: a quote is left open" });
  });

  test("what looks like a secret in its error output stays off the screen", async () => {
    expect(await runTokenCommand(bun("console.error('bad token=abc secret');process.exit(1)"))).toEqual({
      failure: "bad token=… secret",
    });
    expect(
      await runTokenCommand(bun("console.error('refused ghp_1234567890abcdefghij1234 for you');process.exit(1)")),
    ).toEqual({ failure: "refused … for you" });
    expect(withoutSecrets("password: 'hunter 2' then")).toBe("password: … then");
    // A JSON field, a header's scheme, letters only.
    expect(withoutSecrets(`{"access_token":"${"a".repeat(30)}"}`)).toBe('{"access_token":…}');
    expect(withoutSecrets("Authorization: Bearer abcdefghijklmnopqrstuvwxyz")).toBe("Authorization: Bearer …");
    expect(withoutSecrets(`refused ${"x".repeat(40)}`)).toBe("refused …");
    // Each part of a JWT.
    expect(
      withoutSecrets("eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U"),
    ).toBe("….….…");
    // Words, paths, versions and addresses stay.
    expect(withoutSecrets("gh 2.63.0: not logged in to github.example.com")).toBe(
      "gh 2.63.0: not logged in to github.example.com",
    );
    expect(withoutSecrets("dial tcp: lookup vault.corp2.example.com: no such host")).toBe(
      "dial tcp: lookup vault.corp2.example.com: no such host",
    );
  });

  test("out of time, it stops and says so", async () => {
    expect(await runTokenCommand(bun("setInterval(() => {}, 1000)"), { timeoutMs: 1000 })).toEqual({
      failure: "it took over 1 s",
    });
  });

  test("a process it started that keeps its output open (an agent) doesn't hold the token back", async () => {
    // The agent says where it is, to be stopped after: left running, on Windows it holds the test home open, and the
    // home can't be removed. It ends by itself in 20 s too, should stopping it fail.
    const folder = mkdtempSync(join(tmpdir(), "codepulse-token-agent-"));
    const pidFile = join(folder, "agent.pid");
    process.env.CODEPULSE_TEST_AGENT_PID = pidFile;
    try {
      const started = performance.now();
      const result = await runTokenCommand(
        bun(
          "const c = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'], { stdio: ['ignore', 'inherit', 'inherit'] }); require('fs').writeFileSync(process.env.CODEPULSE_TEST_AGENT_PID, String(c.pid)); c.unref(); console.log('tok')",
        ),
      );
      expect(result).toEqual({ token: "tok" });
      // Its moment after the command ended, not the agent's life, nor the 10 s.
      expect(performance.now() - started).toBeLessThan(8000);
    } finally {
      delete process.env.CODEPULSE_TEST_AGENT_PID;
      const pid = Number(readFileSync(pidFile, "utf8"));
      const running = () => {
        try {
          process.kill(pid, 0);
          return true;
        } catch {
          return false;
        }
      };
      if (running()) process.kill(pid);
      // Gone, not only told to go: until then it holds the home it runs in.
      await waitFor(() => !running());
      await removeFolder(folder);
    }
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
    expect(tokens.failure(variable)).toBeNull();
    // Set to nothing, or only spaces: no token, and the banner says why.
    env.GITHUB_TOKEN = "  ";
    expect(tokens.isSet(variable)).toBe(false);
    expect(tokens.failure(variable)).toBe(EMPTY_VARIABLE);
    env.GITHUB_TOKEN = " ghp_x ";
    expect(tokens.isSet(variable)).toBe(true);
    expect(tokens.failure(variable)).toBeNull();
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

  test("a command that gives no token says why, and gives none again without running until Reload", async () => {
    let answer: CommandToken = { failure: "not logged in" };
    let runs = 0;
    const tokens = tokenStore(async () => {
      runs++;
      return answer;
    });
    let changes = 0;
    const stop = tokens.subscribe(() => changes++);
    const gh = command("gh auth token");
    expect(tokens.ran(gh)).toBe(false);
    expect(await tokens.get(gh)).toBeNull();
    expect(tokens.failure(gh)).toBe("not logged in");
    expect(tokens.ran(gh)).toBe(true);
    expect(changes).toBe(1);
    // Still set up: signed in since, Reload has its token.
    expect(tokens.isSet(gh)).toBe(true);
    answer = { token: "gho_new" };
    // Each refresh asks: no run (a password manager would ask each time), the same answer.
    expect(await tokens.get(gh)).toBeNull();
    expect(runs).toBe(1);
    // A refusal is of a token: a command that gave none has nothing refused.
    tokens.refused(gh);
    expect(await tokens.get(gh)).toBeNull();
    expect(runs).toBe(1);
    // Reload runs it again.
    tokens.retry(gh);
    expect(tokens.ran(gh)).toBe(false);
    expect(await tokens.get(gh)).toBe("gho_new");
    expect(tokens.failure(gh)).toBeNull();
    expect(runs).toBe(2);
    // Reload with a token in hand doesn't run it again.
    tokens.retry(gh);
    expect(await tokens.get(gh)).toBe("gho_new");
    expect(runs).toBe(2);
    stop();
    tokens.refused(gh);
    expect(changes).toBe(3);
    // Token from command, none entered: not set up, nothing runs.
    expect(tokens.isSet(command(" "))).toBe(false);
    expect(await tokens.get(command(" "))).toBeNull();
    expect(runs).toBe(2);
  });

  test("a runner that throws is a failure like any other, kept until Reload", async () => {
    let runs = 0;
    const tokens = tokenStore(async () => {
      runs++;
      throw new Error("spawn failed");
    });
    const gh = command("gh auth token");
    expect(await tokens.get(gh)).toBeNull();
    expect(tokens.failure(gh)).toBe("spawn failed");
    expect(await tokens.get(gh)).toBeNull();
    expect(runs).toBe(1);
  });

  test("an answer that comes after its token was refused is no one's: the next ask runs the command again", async () => {
    const answers: ((result: CommandToken) => void)[] = [];
    const tokens = tokenStore(() => new Promise<CommandToken>(resolve => answers.push(resolve)));
    const gh = command("gh auth token");
    const first = tokens.get(gh);
    tokens.refused(gh);
    answers[0]?.({ token: "old" });
    expect(await first).toBe("old");
    expect(tokens.ran(gh)).toBe(false);
    const second = tokens.get(gh);
    expect(answers).toHaveLength(2);
    answers[1]?.({ token: "new" });
    expect(await second).toBe("new");
  });
});

test("a token command's program is looked up on PATH without running it: the guided setup's", async () => {
  expect(await locateTokenProgram("git")).toEqual({ found: true, version: null });
  expect(await locateTokenProgram("codepulse-no-such-program")).toEqual({ found: false, version: null });
});
