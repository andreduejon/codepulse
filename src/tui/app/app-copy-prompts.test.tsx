import { expect, spyOn, test } from "bun:test";
import { resolve } from "node:path";
import * as config from "../../adapters/settings/config";
import * as configWrite from "../../adapters/settings/config-write";
import {
  applyPromptChange,
  copyPromptSettingsIn,
  promptsEnabled,
  promptsInUse,
  withCopyPromptSettings,
} from "../../core/copy-prompts";
import { GITHUB_RUN_COPY } from "../../core/github/copies";
import { SONAR_ISSUES_COPY } from "../../core/sonar/copies";
import { mountApp } from "../../testing/app-harness";
import { makeCommit } from "../../testing/fixtures";
import { withSetup } from "../../testing/ui-harness";
import { eventually, settle, waitForFrame } from "../../testing/wait";

const commits = [makeCommit({ hash: "a".repeat(40), subject: "Main work", parents: [] })];
/** mountApp's repository, as the settings file names it. */
const REPO = resolve("/repo/test");

/** The settings file, as the app reads and writes its prompts through the settings port. */
function promptsFile(initial: Record<string, unknown> = {}, writes = true) {
  let document = initial;
  const spies = [
    spyOn(config, "loadCopyPrompts").mockImplementation(repo =>
      copyPromptSettingsIn(document, resolve(repo), "config.json", []),
    ),
    spyOn(configWrite, "writeCopyPrompts").mockImplementation((repo, change) => {
      if (!writes) return false;
      const key = resolve(repo);
      document = withCopyPromptSettings(
        document,
        key,
        applyPromptChange(copyPromptSettingsIn(document, key, "config.json", []), change),
      );
      return true;
    }),
  ];
  return {
    document: () => document,
    [Symbol.dispose]: () => {
      for (const spy of spies) spy.mockRestore();
    },
  };
}

type App = Awaited<ReturnType<typeof mountApp>>;
async function openPrompts(a: App) {
  await waitForFrame(a.setup, "Main work");
  a.setup.mockInput.pressKey(":");
  await a.setup.mockInput.typeText("prompts");
  a.setup.mockInput.pressEnter();
  await waitForFrame(a.setup, "GitHub · run");
}
const press = async (a: App, key: "up" | "down", times = 1) => {
  for (let at = 0; at < times; at++) {
    a.setup.mockInput.pressArrow(key);
    await settle(a.setup);
  }
};

test("Menu → Prompts edits a copy's prompt, turns the prompts off and resets the prompt", async () => {
  using file = promptsFile();
  await withSetup(await mountApp({ commits, width: 120, height: 40 }), async a => {
    await openPrompts(a);
    expect(a.frame()).not.toContain("for every repository");
    expect(a.lineIndex("Enabled")).toBeLessThan(a.lineIndex("Scope"));
    expect(a.lineIndex("Scope")).toBeLessThan(a.lineIndex("GitHub · run"));
    // Copy and the prompt's start read as inputs' values, ending where Scope's does: no ▾ before Enter.
    const scope = a.lineIndex("Scope");
    const end = (row: number) => (a.rows()[row] ?? "").trimEnd().length;
    expect(a.rows()[scope + 1]).toMatch(/Copy +GitHub · run +$/);
    expect(a.rows()[scope + 2]).toMatch(/Prompt +This is a GitHub Actions run from… +$/);
    expect(end(scope + 1)).toBe(end(scope));
    expect(end(scope + 2)).toBe(end(scope));
    // Enabled, Scope, Copy, then the prompt: Enter opens it whole in an editor under the row, at its end.
    await press(a, "down", 3);
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "enter save");
    expect(a.frame()).toContain("propose the smallest fix.");
    await a.setup.mockInput.typeText(" Answer in English.");
    a.setup.mockInput.pressEnter();
    await eventually(() =>
      expect(file.document()).toEqual({
        copyPrompts: { prompts: { "github.run": `${GITHUB_RUN_COPY.prompt} Answer in English.` } },
      }),
    );
    // Saved, the editor closes: the row shows the prompt's start again.
    await waitForFrame(a.setup, frame => !frame.includes("Answer in English.") && frame.includes("enter edit"));
    // Off: the copies are the JSON alone, the text kept.
    await press(a, "up", 3);
    a.setup.mockInput.pressEnter();
    await eventually(() => expect(file.document()).toMatchObject({ copyPrompts: { enabled: false } }));
    await waitForFrame(a.setup, "[off]");
    // Reset to default: the text the app comes with, which the file doesn't keep.
    await press(a, "down", 4);
    a.setup.mockInput.pressEnter();
    await eventually(() => expect(file.document()).toEqual({ copyPrompts: { enabled: false } }));
  });
});

test("Menu → Prompts' Scope gives the repository prompts of its own, starting as the global ones", async () => {
  using file = promptsFile({ copyPrompts: { prompts: { "github.run": "Global." } } });
  await withSetup(await mountApp({ commits, width: 120, height: 40 }), async a => {
    await openPrompts(a);
    await waitForFrame(a.setup, "Global.");
    await press(a, "down");
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "[repository]");
    expect(file.document()).toMatchObject({
      repos: { [REPO]: { copyPromptScope: "repository", copyPrompts: { prompts: { "github.run": "Global." } } } },
    });
    // Its own prompt changed: the global one stays.
    await press(a, "down", 2);
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "enter save");
    await a.setup.mockInput.typeText(" Own.");
    a.setup.mockInput.pressEnter();
    await eventually(() =>
      expect(file.document()).toEqual({
        copyPrompts: { prompts: { "github.run": "Global." } },
        repos: {
          [REPO]: { copyPromptScope: "repository", copyPrompts: { prompts: { "github.run": "Global. Own." } } },
        },
      }),
    );
    // Back to global: the global prompt shows, the repository's own kept for later.
    await press(a, "up", 2);
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "[global]");
    await eventually(() => expect(a.frame()).not.toContain("Global. Own."));
    expect(file.document()).toMatchObject({
      repos: { [REPO]: { copyPrompts: { prompts: { "github.run": "Global. Own." } } } },
    });
  });
});

test("Menu → Prompts' Copy chooses which copy's prompt the tab shows, from a list of every provider's", async () => {
  using file = promptsFile({ copyPrompts: { prompts: { "sonar.issues": "Mark the false positives." } } });
  await withSetup(await mountApp({ commits, width: 120, height: 40 }), async a => {
    await openPrompts(a);
    await press(a, "down", 2);
    a.setup.mockInput.pressEnter();
    const list = await waitForFrame(a.setup, "Jenkins · build");
    for (const name of ["Snyk · scan", "Snyk · dependencies", "Sonar · analysis"]) expect(list).toContain(name);
    // GitHub's, then Jenkins', Snyk's two and Sonar's issues.
    await press(a, "down", 4);
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "Mark the false positives.");
    const scope = a.lineIndex("Scope");
    expect(a.rows()[scope + 1]).toMatch(/Copy +Sonar · issues +$/);
    expect(a.frame()).not.toContain(SONAR_ISSUES_COPY.prompt.slice(0, 30));
    expect(file.document()).toEqual({ copyPrompts: { prompts: { "sonar.issues": "Mark the false positives." } } });
  });
});

test("after Reset to default greys itself out, the keys still move the cursor and Esc closes the Menu", async () => {
  using _file = promptsFile({ copyPrompts: { prompts: { "github.run": "Mine." } } });
  await withSetup(await mountApp({ commits, width: 120, height: 40 }), async a => {
    await openPrompts(a);
    await press(a, "down", 4);
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "This is a GitHub Actions run");
    // The cursor is on Prompt now, the row above: Enter edits it.
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "shift+enter new line");
    a.setup.mockInput.pressEscape();
    await waitForFrame(a.setup, "enter edit");
    a.setup.mockInput.pressEscape();
    await eventually(() => expect(a.frame()).not.toContain("Reset to default"));
  });
});

test("a change the file can't take holds for the session: the Menu and the copies agree", async () => {
  using _file = promptsFile({}, false);
  await withSetup(await mountApp({ commits, width: 120, height: 40 }), async a => {
    await openPrompts(a);
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "[off]");
    await waitForFrame(a.setup, "Not saved");
    expect(promptsEnabled(promptsInUse(a.state.copyPrompts()))).toBe(false);
  });
});

test("in the prompt shift+enter, ctrl+j and alt+enter start a new line, Enter saves", async () => {
  using file = promptsFile();
  await withSetup(await mountApp({ commits, width: 120, height: 40 }), async a => {
    await openPrompts(a);
    await press(a, "down", 3);
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "shift+enter new line");
    // Kitty's keys, as the test's screen has them: ctrl+j is `j` with ctrl, not a line feed.
    a.setup.mockInput.pressEnter({ shift: true });
    await a.setup.mockInput.typeText("One.");
    a.setup.mockInput.pressKey("j", { ctrl: true });
    await a.setup.mockInput.typeText("Two.");
    a.setup.mockInput.pressEnter({ meta: true });
    await a.setup.mockInput.typeText("Three.");
    a.setup.mockInput.pressEnter();
    await eventually(() =>
      expect(file.document()).toEqual({
        copyPrompts: { prompts: { "github.run": `${GITHUB_RUN_COPY.prompt}\nOne.\nTwo.\nThree.` } },
      }),
    );
  });
});

test("the prompt's editor grows with the text up to 8 lines, then scrolls: nothing is cut", async () => {
  using _file = promptsFile({ copyPrompts: { prompts: { "github.run": "Short." } } });
  await withSetup(await mountApp({ commits, width: 120, height: 40 }), async a => {
    await openPrompts(a);
    await press(a, "down", 3);
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "enter save");
    /** The editor's lines: between its frame's top and bottom, under the Prompt row. */
    const editorLines = () => {
      const rows = a.rows();
      const top = rows.findIndex(row => row.includes("┌"));
      const bottom = rows.findIndex((row, at) => at > top && row.includes("└"));
      return bottom - top - 1;
    };
    expect(editorLines()).toBe(3);
    for (let line = 1; line <= 12; line++) a.setup.mockInput.pressKey("j", { ctrl: true });
    await a.setup.mockInput.typeText("Last line.");
    await waitForFrame(a.setup, "Last line.");
    expect(editorLines()).toBe(8);
  });
});
