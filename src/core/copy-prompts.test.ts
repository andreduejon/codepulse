import { describe, expect, test } from "bun:test";
import {
  type CopyCommand,
  type CopyPromptSettings,
  copyPromptSettingsIn,
  promptFor,
  promptsInUse,
  withCopyPrompt,
  withCopyPromptSettings,
  withEnabled,
  withPrompt,
  withPromptText,
} from "./copy-prompts";

const COPY: CopyCommand = { id: "test.run", label: "Copy run as JSON", prompt: "Find the cause." };
const JSON_COPY = JSON.stringify({ run: 7, jobs: [] }, null, 2);
const settings = (overrides: Partial<CopyPromptSettings> = {}): CopyPromptSettings => ({
  scope: "global",
  global: {},
  repository: null,
  ...overrides,
});

describe("the prompt in a copy", () => {
  test("goes first in the JSON, indented as the rest, and the copy stays one JSON document", () => {
    const copied = withPrompt(JSON_COPY, 'Say "why".');
    expect(copied.startsWith('{\n  "prompt": "Say \\"why\\".",\n  "run": 7,')).toBe(true);
    expect(JSON.parse(copied)).toEqual({ prompt: 'Say "why".', run: 7, jobs: [] });
  });

  test("leaves a copy that isn't a JSON object, and a copy without a prompt, as they are", () => {
    expect(withPrompt("", "Find the cause.")).toBe("");
    expect(withPrompt('{"run":7}', "Find the cause.")).toBe('{"run":7}');
    expect(withPrompt(JSON_COPY, null)).toBe(JSON_COPY);
  });

  test("is the default until changed, none when turned off or emptied", () => {
    expect(promptFor({}, COPY)).toBe("Find the cause.");
    expect(promptFor({ prompts: { "test.run": "  Mine.  " } }, COPY)).toBe("Mine.");
    expect(promptFor({ enabled: false }, COPY)).toBeNull();
    expect(promptFor({ prompts: { "test.run": " " } }, COPY)).toBeNull();
    expect(JSON.parse(withCopyPrompt(JSON_COPY, settings({ global: { enabled: false } }), COPY))).toEqual({
      run: 7,
      jobs: [],
    });
  });

  test("comes from the repository's own set in its scope, the global one's until it has one", () => {
    const global = { prompts: { "test.run": "Global." } };
    const own = { prompts: { "test.run": "Own." } };
    expect(promptsInUse(settings({ global, repository: own }))).toBe(global);
    expect(promptsInUse(settings({ scope: "repository", global, repository: own }))).toBe(own);
    expect(promptsInUse(settings({ scope: "repository", global }))).toBe(global);
  });
});

describe("a set of prompts", () => {
  test("keeps only what differs from the default, so a better default reaches the rest", () => {
    const off = withEnabled({}, false);
    expect(off).toEqual({ enabled: false });
    const mine = withPromptText(off, COPY, "Mine.");
    expect(mine).toEqual({ enabled: false, prompts: { "test.run": "Mine." } });
    expect(withEnabled(withPromptText(mine, COPY, "Find the cause."), true)).toEqual({});
  });
});

describe("the prompts in the settings file", () => {
  test("are read from the top for every repository, and from the repository's settings for its own", () => {
    const warnings: string[] = [];
    const read = copyPromptSettingsIn(
      {
        copyPrompts: { enabled: false, prompts: { "test.run": "Global.", broken: 3 } },
        repos: { "/a": { copyPromptScope: "repository", copyPrompts: { prompts: { "test.run": "Own." } } } },
      },
      "/a",
      "config.json",
      warnings,
    );
    expect(read).toEqual({
      scope: "repository",
      global: { enabled: false, prompts: { "test.run": "Global." } },
      repository: { prompts: { "test.run": "Own." } },
    });
    expect(warnings).toEqual(["config.json: copyPrompts.prompts.broken is not text"]);
    expect(
      copyPromptSettingsIn({ repos: { "/a": { copyPromptScope: "mine" } } }, "/a", "config.json", warnings),
    ).toEqual(settings());
    expect(warnings.at(-1)).toBe("config.json [repos]: copyPromptScope is not global or repository, ignoring");
  });

  test("are written where they are read, the rest kept, the global set leaving the file when it changes nothing", () => {
    const document = { repos: { "/a": { theme: "x" } } };
    const global = withCopyPromptSettings(document, "/a", { global: { prompts: { "test.run": "Mine." } } });
    expect(global).toEqual({ copyPrompts: { prompts: { "test.run": "Mine." } }, repos: { "/a": { theme: "x" } } });
    expect(withCopyPromptSettings(global, "/a", { global: {} })).toEqual(document);
    const own = withCopyPromptSettings(document, "/a", { scope: "repository", repository: {} });
    expect(own).toEqual({ repos: { "/a": { theme: "x", copyPromptScope: "repository", copyPrompts: {} } } });
    // Back to the global set: the repository's own is kept for when it goes back.
    expect(withCopyPromptSettings(own, "/a", { scope: "global" })).toEqual({
      repos: { "/a": { theme: "x", copyPrompts: {} } },
    });
  });
});
