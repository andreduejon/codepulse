import { describe, expect, test } from "bun:test";
import type { TokenSettings } from "../../../core/token";
import { tokenItems } from "./menu-rows";

const rows = (settings: TokenSettings, failure: string | null = null) => {
  const saved: Partial<TokenSettings>[] = [];
  const items = tokenItems({
    settings,
    fallback: "GITHUB_TOKEN",
    save: changes => saved.push(changes),
    tokens: { isSet: () => true, failure: () => failure },
  });
  return { items, saved };
};

describe("a provider's token rows", () => {
  test("Token from cycles between a variable and a command, each with its own row", () => {
    const variable = rows({ tokenEnvVar: "GITHUB_TOKEN" });
    expect(variable.items.map(item => ("label" in item ? item.label : null))).toEqual(["Token from", "Token"]);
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
    expect(row.isDraftValid?.("  ")).toBe(false);
    row.set("  oc whoami --show-token ");
    expect(command.saved).toEqual([{ tokenCommand: "oc whoami --show-token" }]);
  });

  test("a command that gave no token the last time it ran is not valid", () => {
    const failed = rows({ tokenEnvVar: "GITHUB_TOKEN", tokenFrom: "command", tokenCommand: "gh auth token" }, "no");
    const row = failed.items[1];
    expect(row?.kind === "editable" && row.valid?.()).toBe(false);
  });
});
