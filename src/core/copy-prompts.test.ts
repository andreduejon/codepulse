import { describe, expect, test } from "bun:test";
import {
  applyPromptChange,
  type CopyCommand,
  type CopyPromptSettings,
  copyPromptSettingsIn,
  fittingInsert,
  promptFor,
  promptLength,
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
    const global = withCopyPromptSettings(document, "/a", settings({ global: { prompts: { "test.run": "Mine." } } }));
    expect(global).toEqual({ copyPrompts: { prompts: { "test.run": "Mine." } }, repos: { "/a": { theme: "x" } } });
    expect(withCopyPromptSettings(global, "/a", settings())).toEqual(document);
    const own = withCopyPromptSettings(document, "/a", settings({ scope: "repository", repository: {} }));
    expect(own).toEqual({ repos: { "/a": { theme: "x", copyPromptScope: "repository", copyPrompts: {} } } });
    // Back to the global set: the repository's own is kept for when it goes back.
    expect(withCopyPromptSettings(own, "/a", settings({ repository: {} }))).toEqual({
      repos: { "/a": { theme: "x", copyPrompts: {} } },
    });
    // A repository without settings gets none for the global set alone.
    expect(withCopyPromptSettings({}, "/b", settings({ global: { enabled: false } }))).toEqual({
      copyPrompts: { enabled: false },
    });
  });

  test("a change applies to the set of the scope, a repository's own starting as the global one", () => {
    const global = { prompts: { "test.run": "Global." } };
    const own = applyPromptChange(settings({ global }), { kind: "scope", scope: "repository" });
    expect(own).toEqual({ scope: "repository", global, repository: global });
    const changed = applyPromptChange(own, { kind: "text", copy: COPY, text: " Own.\r\nTwo. " });
    expect(changed.repository).toEqual({ prompts: { "test.run": "Own.\nTwo." } });
    expect(changed.global).toBe(global);
    expect(applyPromptChange(settings(), { kind: "enabled", enabled: false }).global).toEqual({ enabled: false });
    // The default again, trimmed: nothing kept.
    expect(
      applyPromptChange(settings({ global }), { kind: "text", copy: COPY, text: "Find the cause. " }).global,
    ).toEqual({});
  });
});

describe("the prompt's 1000 characters", () => {
  test("a character is what shows as one: wide, an emoji of several, a flag, an accent written in two", () => {
    expect(promptLength("abc")).toBe(3);
    expect(promptLength("字界")).toBe(2);
    expect(promptLength("👨‍👩‍👧‍👦")).toBe(1);
    expect(promptLength("🇩🇪")).toBe(1);
    expect(promptLength("e\u0301")).toBe(1);
    expect(promptLength("a\nb")).toBe(3);
  });

  test("an insert keeps what fits, never a character cut in two, and nothing once the prompt is full or over", () => {
    expect(fittingInsert("XYZ", 998, 1000)).toBe("XY");
    expect(fittingInsert("字👨‍👩‍👧‍👦界", 998, 1000)).toBe("字👨‍👩‍👧‍👦");
    expect(fittingInsert("X", 1000, 1000)).toBe("");
    expect(fittingInsert("X", 1500, 1000)).toBe("");
    expect(fittingInsert("short", 0, 1000)).toBe("short");
  });
});

describe("a change goes where the Menu showed it", () => {
  const copy = { id: "github.run", label: "Copy run as JSON", prompt: "Default." };
  test("another window switched the scope since: the text still goes to the set the user changed", () => {
    // This window showed the global set; the file says repository now.
    const now = { scope: "repository" as const, global: {}, repository: {} };
    const next = applyPromptChange(now, { kind: "text", copy, text: "Mine.", in: "global" });
    expect(next.global).toEqual({ prompts: { "github.run": "Mine." } });
    expect(next.repository).toEqual({});
    // Without a scope named, the change goes to the file's.
    expect(applyPromptChange(now, { kind: "enabled", enabled: false }).repository).toEqual({ enabled: false });
  });

  test("a prompt longer than 1000 characters in the file is kept, and Debug says so", () => {
    const warnings: string[] = [];
    const long = "x".repeat(1001);
    const settings = copyPromptSettingsIn(
      { copyPrompts: { prompts: { "github.run": long } } },
      "/repo",
      "config.json",
      warnings,
    );
    expect(settings.global.prompts?.["github.run"]).toBe(long);
    expect(warnings).toEqual(["config.json: copyPrompts.prompts.github.run is longer than 1000 characters, kept"]);
  });
});
