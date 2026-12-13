import { describe, expect, test } from "bun:test";
import {
  type CopyCommand,
  changedPrompts,
  copyPromptsIn,
  promptFor,
  withCopyPrompt,
  withCopyPrompts,
  withPrompt,
} from "./copy-prompts";

const COPY: CopyCommand = { id: "test.run", label: "Copy run as JSON", prompt: "Find the cause." };
const JSON_COPY = JSON.stringify({ run: 7, jobs: [] }, null, 2);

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
    expect(promptFor({ "test.run": { text: "  Mine.  " } }, COPY)).toBe("Mine.");
    expect(promptFor({ "test.run": { enabled: false } }, COPY)).toBeNull();
    expect(promptFor({ "test.run": { text: " " } }, COPY)).toBeNull();
    expect(JSON.parse(withCopyPrompt(JSON_COPY, { "test.run": { enabled: false } }, COPY))).toEqual({
      run: 7,
      jobs: [],
    });
  });
});

describe("the prompts' settings", () => {
  test("keep only what differs from the default, so a better default reaches the rest", () => {
    const off = changedPrompts({}, COPY, { enabled: false });
    expect(off).toEqual({ "test.run": { enabled: false } });
    const mine = changedPrompts(off, COPY, { text: "Mine." });
    expect(mine).toEqual({ "test.run": { enabled: false, text: "Mine." } });
    expect(changedPrompts(mine, COPY, { enabled: true, text: "Find the cause." })).toEqual({});
    expect(changedPrompts({ other: { enabled: false } }, COPY, { text: "Find the cause." })).toEqual({
      other: { enabled: false },
    });
  });

  test("are read from the file's top level, what is wrong in them named", () => {
    const warnings: string[] = [];
    const prompts = copyPromptsIn(
      { copyPrompts: { "test.run": { enabled: false, text: 3 }, broken: "yes" }, repos: {} },
      "config.json",
      warnings,
    );
    expect(prompts).toEqual({ "test.run": { enabled: false } });
    expect(warnings).toEqual([
      "config.json: copyPrompts.test.run.text is not text",
      "config.json: copyPrompts.broken is not an object, ignoring",
    ]);
    expect(copyPromptsIn({ copyPrompts: [] }, "config.json", warnings)).toEqual({});
    expect(copyPromptsIn({}, "config.json", [])).toEqual({});
  });

  test("are written at the top, the repositories' settings kept, and leave the file when empty", () => {
    const document = { repos: { "/a": { theme: "x" } } };
    const written = withCopyPrompts(document, { "test.run": { text: "Mine." } });
    expect(written).toEqual({ copyPrompts: { "test.run": { text: "Mine." } }, repos: { "/a": { theme: "x" } } });
    expect(withCopyPrompts(written, {})).toEqual(document);
  });
});
