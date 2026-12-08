import { describe, expect, test } from "bun:test";
import type { TokenSettings } from "../../../core/token";
import { tokenItems } from "./menu-rows";

const rows = (settings: TokenSettings, failure: string | null = null, ran?: boolean) => {
  const saved: Partial<TokenSettings>[] = [];
  const checked: TokenSettings[] = [];
  const items = tokenItems({
    settings,
    fallback: "GITHUB_TOKEN",
    save: changes => saved.push(changes),
    tokens: {
      isSet: () => true,
      failure: () => failure,
      ...(ran === undefined ? {} : { ran: () => ran }),
      check: settings => checked.push(settings),
    },
  });
  return { items, saved, checked };
};

describe("a provider's token rows", () => {
  test("Token from cycles between a variable and a command, each with its own row", () => {
    const variable = rows({ tokenEnvVar: "GITHUB_TOKEN" });
    expect(variable.items.map(item => ("label" in item ? item.label : null))).toEqual(["Token from", "Token variable"]);
    const from = variable.items[0];
    if (from?.kind !== "cycle") throw new Error("expected the Token from row");
    expect(from.options).toEqual(["variable", "command"]);
    expect(from.get()).toBe("variable");
    from.set("command");
    expect(variable.saved).toEqual([{ tokenFrom: "command" }]);

    const command = rows({ tokenEnvVar: "GITHUB_TOKEN", tokenFrom: "command", tokenCommand: "gh auth token" });
    expect(command.items.map(item => ("label" in item ? item.label : null))).toEqual(["Token from", "Command"]);
    const row = command.items[1];
    if (row?.kind !== "editable") throw new Error("expected the Command row");
    expect(row.get()).toBe("gh auth token");
    expect(row.valid?.()).toBe(true);
    expect(row.isDraftValid?.('gh "auth')).toBe(false);
    // Entered, it runs at once, so its mark says whether it gives a token.
    row.set("  oc whoami --show-token ");
    expect(command.saved).toEqual([{ tokenCommand: "oc whoami --show-token" }]);
    expect(command.checked).toEqual([
      { tokenEnvVar: "GITHUB_TOKEN", tokenFrom: "command", tokenCommand: "oc whoami --show-token" },
    ]);
    // Empty clears it: nothing runs.
    expect(row.isDraftValid?.("  ")).toBe(true);
    row.set("  ");
    expect(command.saved.at(-1)).toEqual({ tokenCommand: "" });
    expect(command.checked).toHaveLength(1);
    // A long command keeps its program when cut.
    expect(row.keepStart).toBe(true);
  });

  test("a command that hasn't run has no mark yet: neither ✓ nor ✗", () => {
    const waiting = rows(
      { tokenEnvVar: "GITHUB_TOKEN", tokenFrom: "command", tokenCommand: "gh auth token" },
      null,
      false,
    );
    const row = waiting.items[1];
    expect(row?.kind === "editable" && row.valid?.()).toBeNull();
    const ran = rows({ tokenEnvVar: "GITHUB_TOKEN", tokenFrom: "command", tokenCommand: "gh auth token" }, null, true);
    const done = ran.items[1];
    expect(done?.kind === "editable" && done.valid?.()).toBe(true);
  });

  test("a command that gave no token the last time it ran is not valid", () => {
    const failed = rows({ tokenEnvVar: "GITHUB_TOKEN", tokenFrom: "command", tokenCommand: "gh auth token" }, "no");
    const row = failed.items[1];
    expect(row?.kind === "editable" && row.valid?.()).toBe(false);
  });
});
