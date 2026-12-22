import { expect, spyOn, test } from "bun:test";
import { resolve } from "node:path";
import { KeyCodes } from "@opentui/core/testing";
import * as config from "../../adapters/settings/config";
import * as configWrite from "../../adapters/settings/config-write";
import {
  applyPromptChange,
  copyPromptSettingsIn,
  promptsEnabled,
  promptsInUse,
  withCopyPrompt,
  withCopyPromptSettings,
} from "../../core/copy-prompts";
import { GITHUB_RUN_COPY } from "../../core/github/copies";
import { SONAR_ISSUES_COPY } from "../../core/sonar/copies";
import { mountApp } from "../../testing/app-harness";
import { makeCommit } from "../../testing/fixtures";
import { withSetup } from "../../testing/ui-harness";
import { eventually, pause, settle, waitForFrame } from "../../testing/wait";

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
    // Copy reads as an input's value, ending where Scope's does: no ▾ before Enter.
    const scope = a.lineIndex("Scope");
    const end = (row: number) => (a.rows()[row] ?? "").trimEnd().length;
    expect(a.rows()[scope + 1]).toMatch(/Copy +GitHub · run +$/);
    expect(end(scope + 1)).toBe(end(scope));
    // The prompt shows in a box under its label.
    expect(a.frame()).toContain("This is a GitHub Actions run from codepulse");
    // Enabled, Scope, Copy, then the prompt (Reset to default above it is off while the prompt is the default): Enter
    // edits it where it shows, at its end.
    await press(a, "down", 3);
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "enter save");
    await a.setup.mockInput.typeText(" Answer in English.");
    a.setup.mockInput.pressEnter();
    await eventually(() =>
      expect(file.document()).toEqual({
        copyPrompts: { prompts: { "github.run": `${GITHUB_RUN_COPY.prompt} Answer in English.` } },
      }),
    );
    // Saved, Reset to default comes on above the prompt and the cursor stays on the prompt: a second Enter edits it
    // again, never resets what was just written.
    await waitForFrame(a.setup, frame => frame.includes("English.") && frame.includes("enter edit"));
    expect(a.frame()).not.toContain("enter confirm");
    // Off: the copies are the JSON alone, the text kept. Reset to default is on now, above the prompt.
    await press(a, "up", 4);
    a.setup.mockInput.pressEnter();
    await eventually(() => expect(file.document()).toMatchObject({ copyPrompts: { enabled: false } }));
    await waitForFrame(a.setup, "[off]");
    // Reset to default: the text the app comes with, which the file doesn't keep.
    await press(a, "down", 3);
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
    // Its own prompt changed: the global one stays. Copy, Reset to default, then the prompt.
    await press(a, "down", 3);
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
    await press(a, "up", 3);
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
    await press(a, "down", 3);
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "This is a GitHub Actions run");
    // The cursor is on the prompt now, the row below: Enter edits it.
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "ctrl+j new line");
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
    // What a copy carries is what the Menu shows: the JSON alone.
    expect(withCopyPrompt('{\n  "run": 7\n}', a.state.copyPrompts(), GITHUB_RUN_COPY)).toBe('{\n  "run": 7\n}');
  });
});

test("in the prompt shift+enter, ctrl+j, alt+enter and ctrl+enter start a new line, Enter saves", async () => {
  using file = promptsFile();
  await withSetup(await mountApp({ commits, width: 120, height: 40 }), async a => {
    await openPrompts(a);
    await press(a, "down", 3);
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "ctrl+j new line");
    // Kitty's keys, as the test's screen has them: ctrl+j is `j` with ctrl, not a line feed.
    a.setup.mockInput.pressEnter({ shift: true });
    await a.setup.mockInput.typeText("One.");
    a.setup.mockInput.pressKey("j", { ctrl: true });
    await a.setup.mockInput.typeText("Two.");
    a.setup.mockInput.pressEnter({ meta: true });
    await a.setup.mockInput.typeText("Three.");
    a.setup.mockInput.pressEnter({ ctrl: true });
    await a.setup.mockInput.typeText("Four.");
    a.setup.mockInput.pressEnter();
    await eventually(() =>
      expect(file.document()).toEqual({
        copyPrompts: { prompts: { "github.run": `${GITHUB_RUN_COPY.prompt}\nOne.\nTwo.\nThree.\nFour.` } },
      }),
    );
  });
});

test("the prompt shows whole, its box as tall as its lines, and grows as it is written", async () => {
  const long = Array.from({ length: 9 }, (_, at) => `Line ${at + 1} of the prompt.`).join("\n");
  using _file = promptsFile({ copyPrompts: { prompts: { "github.run": long } } });
  await withSetup(await mountApp({ commits, width: 120, height: 40 }), async a => {
    await openPrompts(a);
    await waitForFrame(a.setup, "Line 9 of the prompt.");
    // Reset to default above, then every line and, an empty line under them, its characters counted at the right.
    expect(a.lineIndex("Reset to default")).toBe(a.lineIndex("Edit prompt") - 1);
    expect(a.lineIndex("Line 9 of the prompt.") - a.lineIndex("Line 1 of the prompt.")).toBe(8);
    const counter = a.lineIndex("197/1000");
    expect(counter).toBe(a.lineIndex("Line 9 of the prompt.") + 2);
    expect(a.rows()[counter]).toMatch(/^ +197\/1000 +$/);
    await press(a, "down", 4);
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "enter save");
    a.setup.mockInput.pressKey("j", { ctrl: true });
    await a.setup.mockInput.typeText("Line 10.");
    const frame = await waitForFrame(a.setup, "206/1000");
    expect(frame).toContain("Line 1 of the prompt.");
    expect(a.lineIndex("Line 10.")).toBe(a.lineIndex("Line 9 of the prompt.") + 1);
    expect(a.lineIndex("206/1000")).toBe(a.lineIndex("Line 10.") + 2);
  });
});

test("a prompt takes at most 1000 characters, and the Menu follows its cursor down to the counter", async () => {
  using file = promptsFile({ copyPrompts: { prompts: { "github.run": "x".repeat(995) } } });
  await withSetup(await mountApp({ commits, width: 120, height: 30 }), async a => {
    await openPrompts(a);
    // Taller than the Menu: the counter under it is out of view until the cursor at its end brings it.
    expect(a.frame()).not.toContain("995/1000");
    await press(a, "down", 4);
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "enter save");
    await waitForFrame(a.setup, "995/1000");
    const below = String(a.cellOf("995/1000")?.fg);
    await a.setup.mockInput.typeText("abcdefghij");
    // What went past 1000 characters is left out. Full, the count says so in another colour.
    await waitForFrame(a.setup, "1000/1000");
    expect(String(a.cellOf("1000/1000")?.fg)).not.toBe(below);
    a.setup.mockInput.pressEnter();
    await eventually(() =>
      expect(file.document()).toEqual({ copyPrompts: { prompts: { "github.run": `${"x".repeat(995)}abcde` } } }),
    );
  });
});

test("a prompt opened before the screen is drawn again still brings its cursor and counter into view", async () => {
  using _file = promptsFile({ copyPrompts: { prompts: { "github.run": "x".repeat(995) } } });
  await withSetup(await mountApp({ commits, width: 120, height: 30 }), async a => {
    await openPrompts(a);
    await press(a, "down", 4);
    // A slow machine: no frame is drawn before the Menu first tries to show the cursor, so the editor isn't laid out.
    const { renderer } = a.setup;
    const requestRender = renderer.requestRender;
    renderer.requestRender = () => {};
    a.setup.mockInput.pressEnter();
    await pause(100);
    renderer.requestRender = requestRender;
    await waitForFrame(a.setup, "995/1000");
  });
});

test("Copy's list is a plain list: j/k move in it, a letter changes nothing, and it marks the prompts changed", async () => {
  using _file = promptsFile({ copyPrompts: { prompts: { "sonar.issues": "Mark the false positives." } } });
  await withSetup(await mountApp({ commits, width: 120, height: 40 }), async a => {
    await openPrompts(a);
    await press(a, "down", 2);
    a.setup.mockInput.pressEnter();
    const list = await waitForFrame(a.setup, "Jenkins · build");
    // Sonar's issues prompt is not its default: the list says so. The others are as they came.
    expect(list).toMatch(/Sonar · issues +changed/);
    expect(list).not.toMatch(/GitHub · run +changed/);
    // The field keeps the value where the row showed it, at the right, as Scope's value ends.
    const scope = a.lineIndex("Scope");
    const end = (row: number) => (a.rows()[row] ?? "").trimEnd().length;
    expect(end(scope + 1)).toBe(end(scope));
    for (const key of ["j", "j", "s", "k"]) {
      a.setup.mockInput.pressKey(key);
      await settle(a.setup);
    }
    expect(a.frame()).toContain("Jenkins · build");
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, frame => /Copy +Jenkins · build +$/m.test(frame));
  });
});

test("at 1000 characters wide ones stay whole: a key or a paste past the limit changes nothing it holds, and undo works", async () => {
  // 990 characters, ten of them wide: at the start, so a cell and a character are not the same place.
  const full = `${"字".repeat(10)}${"x".repeat(980)}`;
  using file = promptsFile({ copyPrompts: { prompts: { "github.run": full } } });
  await withSetup(await mountApp({ commits, width: 120, height: 60 }), async a => {
    await openPrompts(a);
    await press(a, "down", 4);
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "990/1000");
    // A paste of 15 keeps the first 10, whole characters only.
    await a.setup.mockInput.pasteBracketedText("界界界界界abcdefghij");
    await waitForFrame(a.setup, "1000/1000");
    // Full: a key and a new line take nothing.
    await a.setup.mockInput.typeText("Q");
    a.setup.mockInput.pressKey("j", { ctrl: true });
    await settle(a.setup);
    expect(a.frame()).toContain("1000/1000");
    // Undo takes back the paste: nothing refused cleared it.
    a.setup.mockInput.pressKey("-", { ctrl: true });
    await waitForFrame(a.setup, "990/1000");
    await a.setup.mockInput.pasteBracketedText("界界界界界abcdefghij");
    await waitForFrame(a.setup, "1000/1000");
    a.setup.mockInput.pressEnter();
    await eventually(() =>
      expect(file.document()).toEqual({ copyPrompts: { prompts: { "github.run": `${full}界界界界界abcde` } } }),
    );
  });
});

test("on a small screen the Menu follows the prompt's cursor up and down, and after a resize", async () => {
  const long = Array.from({ length: 14 }, (_, at) => `Line ${at + 1}.`).join("\n");
  using _file = promptsFile({ copyPrompts: { prompts: { "github.run": long } } });
  await withSetup(await mountApp({ commits, width: 100, height: 30 }), async a => {
    await openPrompts(a);
    await press(a, "down", 4);
    a.setup.mockInput.pressEnter();
    // Opened at its end: the last line and the counter show.
    await waitForFrame(a.setup, frame => frame.includes("Line 14.") && frame.includes("/1000"));
    // ↑ to the first line: the Menu follows it up.
    for (let line = 0; line < 13; line++) a.setup.mockInput.pressArrow("up");
    await waitForFrame(a.setup, frame => frame.includes("Line 1.") && !frame.includes("Line 14."));
    // ↓ back to the end, then a smaller screen: the cursor's line and the counter still show.
    for (let line = 0; line < 13; line++) a.setup.mockInput.pressArrow("down");
    await waitForFrame(a.setup, frame => frame.includes("Line 14.") && frame.includes("/1000"));
    a.setup.resize(80, 20);
    await waitForFrame(a.setup, frame => frame.includes("Line 14.") && frame.includes("/1000"));
  });
});

test("a resize drawn late (a slow machine) still brings the cursor's line and the counter into view", async () => {
  const long = Array.from({ length: 14 }, (_, at) => `Line ${at + 1}.`).join("\n");
  using _file = promptsFile({ copyPrompts: { prompts: { "github.run": long } } });
  await withSetup(await mountApp({ commits, width: 100, height: 30 }), async a => {
    await openPrompts(a);
    await press(a, "down", 4);
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, frame => frame.includes("Line 14.") && frame.includes("/1000"));
    // No frame is drawn before the Menu's first look after the resize: the rows are still where they were.
    const { renderer } = a.setup;
    const requestRender = renderer.requestRender;
    renderer.requestRender = () => {};
    a.setup.resize(80, 20);
    await pause(100);
    renderer.requestRender = requestRender;
    renderer.requestRender();
    await waitForFrame(a.setup, frame => frame.includes("Line 14.") && frame.includes("/1000"), { timeoutMs: 1500 });
  });
});

test("a click on the counter while the prompt is edited keeps the editor's keys", async () => {
  using file = promptsFile();
  await withSetup(await mountApp({ commits, width: 120, height: 40 }), async a => {
    await openPrompts(a);
    await press(a, "down", 3);
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "ctrl+j new line");
    await a.click("/1000");
    await settle(a.setup);
    await a.setup.mockInput.typeText(" Kept.");
    a.setup.mockInput.pressEnter();
    await eventually(() =>
      expect(file.document()).toEqual({
        copyPrompts: { prompts: { "github.run": `${GITHUB_RUN_COPY.prompt} Kept.` } },
      }),
    );
  });
});

test("at 1000 characters a key in the middle of the prompt is refused as one at its end", async () => {
  using file = promptsFile({ copyPrompts: { prompts: { "github.run": "x".repeat(995) } } });
  await withSetup(await mountApp({ commits, width: 120, height: 60 }), async a => {
    await openPrompts(a);
    await press(a, "down", 4);
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "995/1000");
    // Home: the start of the prompt, ahead of every x.
    a.setup.mockInput.pressKey(KeyCodes.HOME);
    await settle(a.setup);
    await a.setup.mockInput.typeText("abcdefghij");
    await waitForFrame(a.setup, "1000/1000");
    a.setup.mockInput.pressEnter();
    await eventually(() =>
      expect(file.document()).toEqual({ copyPrompts: { prompts: { "github.run": `abcde${"x".repeat(995)}` } } }),
    );
  });
});

test("a prompt the file keeps past 1000 characters shows whole, its count in another colour, and takes no more", async () => {
  const long = "y".repeat(1005);
  using file = promptsFile({ copyPrompts: { prompts: { "github.run": long } } });
  await withSetup(await mountApp({ commits, width: 120, height: 60 }), async a => {
    await openPrompts(a);
    await press(a, "down", 4);
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "1005/1000");
    const over = String(a.cellOf("1005/1000")?.fg);
    await a.setup.mockInput.typeText("Q");
    await settle(a.setup);
    expect(a.frame()).toContain("1005/1000");
    // Six taken out, it is under the limit again: the count is muted as any other.
    for (let at = 0; at < 6; at++) a.setup.mockInput.pressBackspace();
    await waitForFrame(a.setup, "999/1000");
    expect(String(a.cellOf("999/1000")?.fg)).not.toBe(over);
    a.setup.mockInput.pressEnter();
    await eventually(() =>
      expect(file.document()).toEqual({ copyPrompts: { prompts: { "github.run": "y".repeat(999) } } }),
    );
  });
});

test("a click on another row while the prompt is edited saves the draft first", async () => {
  using file = promptsFile();
  await withSetup(await mountApp({ commits, width: 120, height: 40 }), async a => {
    await openPrompts(a);
    await press(a, "down", 3);
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "ctrl+j new line");
    await a.setup.mockInput.typeText(" Clicked away.");
    // Copy: the draft is saved, and Copy's list opens.
    await a.click("Copy");
    await eventually(() =>
      expect(file.document()).toEqual({
        copyPrompts: { prompts: { "github.run": `${GITHUB_RUN_COPY.prompt} Clicked away.` } },
      }),
    );
    await waitForFrame(a.setup, "Jenkins · build");
  });
});

test("Esc in the prompt drops the draft: the file and the prompt shown stay as they were", async () => {
  using file = promptsFile();
  await withSetup(await mountApp({ commits, width: 120, height: 40 }), async a => {
    await openPrompts(a);
    await press(a, "down", 3);
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "ctrl+j new line");
    await a.setup.mockInput.typeText(" Dropped.");
    await waitForFrame(a.setup, "Dropped.");
    a.setup.mockInput.pressEscape();
    await waitForFrame(a.setup, frame => frame.includes("enter edit") && !frame.includes("Dropped."));
    expect(file.document()).toEqual({});
  });
});

test("the Menu opens again on the copy chosen last, and its list closes when the Menu scrolls", async () => {
  using _file = promptsFile({ copyPrompts: { prompts: { "sonar.issues": "Mark the false positives." } } });
  await withSetup(await mountApp({ commits, width: 120, height: 40 }), async a => {
    await openPrompts(a);
    await press(a, "down", 2);
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "Jenkins · build");
    await press(a, "down", 4);
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "Mark the false positives.");
    a.setup.mockInput.pressEscape();
    await eventually(() => expect(a.frame()).not.toContain("Mark the false positives."));
    a.setup.mockInput.pressKey(":");
    await a.setup.mockInput.typeText("prompts");
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, frame => /Copy +Sonar · issues +$/m.test(frame));
    // Its list open, the wheel on the Menu's rows closes it: it would stay where the field was.
    await press(a, "down", 2);
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "Jenkins · build");
    const { x, y } = a.point("Enabled");
    await a.setup.mockMouse.scroll(x, y, "down");
    await eventually(() => expect(a.frame()).not.toContain("Jenkins · build"));
    expect(a.frame()).toMatch(/Copy +Sonar · issues +$/m);
  });
});

test("on a small screen Copy's list keeps under the Menu's tabs, two copies and the way to more in view", async () => {
  using _file = promptsFile();
  await withSetup(await mountApp({ commits, width: 80, height: 20 }), async a => {
    await openPrompts(a);
    await press(a, "down", 2);
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "Jenkins · build");
    const tabs = a.lineIndex("Prompts");
    const first = a.rows().findIndex((row, at) => at > tabs && row.includes("┌"));
    // Its frame starts below the tabs, never over the Menu's title or its tabs.
    expect(first).toBeGreaterThan(tabs);
    expect(a.lineIndex("GitHub · run")).toBeLessThan(a.lineIndex("Jenkins · build"));
    expect(a.frame()).toContain("↓  more");
  });
});

test("at 1000 characters a new line or a paste over what is selected replaces it, and never passes the limit", async () => {
  using file = promptsFile({ copyPrompts: { prompts: { "github.run": "x".repeat(1000) } } });
  await withSetup(await mountApp({ commits, width: 120, height: 60 }), async a => {
    await openPrompts(a);
    await press(a, "down", 4);
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "1000/1000");
    // Five selected, a new line takes their place: 996.
    for (let at = 0; at < 5; at++) a.setup.mockInput.pressArrow("left", { shift: true });
    await settle(a.setup);
    a.setup.mockInput.pressKey("j", { ctrl: true });
    await waitForFrame(a.setup, "996/1000");
    // Four selected again (the new line among them): room for eight. A paste of nine, a Windows line end one of them,
    // keeps eight, the line end saved as one.
    for (let at = 0; at < 4; at++) a.setup.mockInput.pressArrow("left", { shift: true });
    await settle(a.setup);
    await a.setup.mockInput.pasteBracketedText("A\r\nBCDEFGH");
    await waitForFrame(a.setup, "1000/1000");
    a.setup.mockInput.pressEnter();
    await eventually(() =>
      expect(file.document()).toEqual({ copyPrompts: { prompts: { "github.run": `${"x".repeat(992)}A\nBCDEFG` } } }),
    );
  });
});

test("ctrl+j as a terminal without Kitty keys sends it, a line feed, starts a new line, and the copy carries it", async () => {
  using file = promptsFile({ copyPrompts: { prompts: { "github.run": "One." } } });
  await withSetup(await mountApp({ commits, width: 120, height: 40 }), async a => {
    await openPrompts(a);
    await press(a, "down", 4);
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "enter save");
    a.setup.renderer.stdin.emit("data", Buffer.from("\n"));
    await settle(a.setup);
    a.setup.renderer.stdin.emit("data", Buffer.from("Two."));
    await waitForFrame(a.setup, "Two.");
    a.setup.mockInput.pressEnter();
    await eventually(() =>
      expect(file.document()).toEqual({ copyPrompts: { prompts: { "github.run": "One.\nTwo." } } }),
    );
    // The copy as JSON carries the prompt as the Menu saved it, as its first field.
    expect(withCopyPrompt('{\n  "run": 7\n}', a.state.copyPrompts(), GITHUB_RUN_COPY)).toBe(
      '{\n  "prompt": "One.\\nTwo.",\n  "run": 7\n}',
    );
  });
});

test("at 80×24 Copy's list opens on the chosen copy, and the Menu's footer stays whole", async () => {
  using _file = promptsFile();
  await withSetup(await mountApp({ commits, width: 80, height: 24 }), async a => {
    await openPrompts(a);
    await press(a, "down", 2);
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "Jenkins · build");
    // The last copy chosen, the list opens again where it is.
    await press(a, "down", 5);
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, frame => /Copy +Sonar · analysis +$/m.test(frame));
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "↑  more");
    // No room below, it opens above over the Menu's title: the chosen copy among its lines, the footer whole.
    const copy = a.lineIndex("Copy");
    expect(a.rows().findIndex((row, at) => at !== copy && row.includes("│ Sonar · analysis"))).toBeGreaterThan(-1);
    expect(a.frame()).toContain("↑/↓ navigate · enter choose · esc cancel");
  });
});

test("a click on Copy's row while its list is open closes the list and keeps the copy", async () => {
  using _file = promptsFile();
  await withSetup(await mountApp({ commits, width: 120, height: 40 }), async a => {
    await openPrompts(a);
    await press(a, "down", 2);
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "Jenkins · build");
    await a.click("Copy");
    await eventually(() => expect(a.frame()).not.toContain("Jenkins · build"));
    expect(a.frame()).toMatch(/Copy +GitHub · run +$/m);
    // Closed, Enter opens it again: the click left nothing half done.
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "Jenkins · build");
  });
});

test("a drag over Copy's row while its list is open leaves the list open", async () => {
  using _file = promptsFile();
  await withSetup(await mountApp({ commits, width: 120, height: 40 }), async a => {
    await openPrompts(a);
    await press(a, "down", 2);
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "Jenkins · build");
    const copy = a.point("Copy", 0);
    await a.setup.mockMouse.drag(copy.x, copy.y, copy.x + "Copy".length + 1, copy.y);
    await settle(a.setup);
    expect(a.frame()).toContain("Jenkins · build");
  });
});

test("ctrl+z undoes and ctrl+y redoes in the prompt, as terminals without Kitty keys send them too", async () => {
  using file = promptsFile({ copyPrompts: { prompts: { "github.run": "One." } } });
  await withSetup(await mountApp({ commits, width: 120, height: 40 }), async a => {
    await openPrompts(a);
    await press(a, "down", 4);
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "enter save");
    await a.setup.mockInput.pasteBracketedText(" Two.");
    await waitForFrame(a.setup, "One. Two.");
    // As Kitty keys send it, then as a control byte: undo, redo, undo.
    a.setup.mockInput.pressKey("z", { ctrl: true });
    await waitForFrame(a.setup, frame => !frame.includes("Two."));
    a.setup.renderer.stdin.emit("data", Buffer.from("\x19"));
    await waitForFrame(a.setup, "One. Two.");
    a.setup.renderer.stdin.emit("data", Buffer.from("\x1a"));
    await waitForFrame(a.setup, frame => !frame.includes("Two."));
    a.setup.mockInput.pressEnter();
    await settle(a.setup);
    expect(file.document()).toEqual({ copyPrompts: { prompts: { "github.run": "One." } } });
  });
});
