import { expect, spyOn, test } from "bun:test";
import * as config from "../../adapters/settings/config";
import * as configWrite from "../../adapters/settings/config-write";
import type { CopyPrompts } from "../../core/copy-prompts";
import { GITHUB_RUN_COPY } from "../../core/github/copies";
import { SONAR_ISSUES_COPY } from "../../core/sonar/copies";
import { mountApp } from "../../testing/app-harness";
import { makeCommit } from "../../testing/fixtures";
import { withSetup } from "../../testing/ui-harness";
import { eventually, settle, waitForFrame } from "../../testing/wait";

const commits = [makeCommit({ hash: "a".repeat(40), subject: "Main work", parents: [] })];

/** The settings file's prompts, as the app reads and writes them through the settings port. */
function promptsFile(initial: CopyPrompts = {}) {
  let stored = initial;
  const spies = [
    spyOn(config, "loadCopyPrompts").mockImplementation(() => stored),
    spyOn(configWrite, "writeCopyPrompts").mockImplementation(next => {
      stored = next;
      return true;
    }),
  ];
  return {
    stored: () => stored,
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
  await waitForFrame(a.setup, "for every repository");
}
const press = async (a: App, key: "up" | "down") => {
  a.setup.mockInput.pressArrow(key);
  await settle(a.setup);
};

test("Menu → Prompts edits the copy's prompt, turns it off and resets it, for every repository", async () => {
  using file = promptsFile();
  await withSetup(await mountApp({ commits, width: 120, height: 40 }), async a => {
    await openPrompts(a);
    expect(a.frame()).toContain("GitHub · Copy run as JSON");
    expect(a.frame()).toContain("This is a GitHub Actions run from codepulse");
    // Copy, Prompt in the copy, then the prompt: Enter edits it where it shows, at its end.
    await press(a, "down");
    await press(a, "down");
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "enter save");
    await a.setup.mockInput.typeText(" Answer in English.");
    a.setup.mockInput.pressEnter();
    await eventually(() =>
      expect(file.stored()).toEqual({ "github.run": { text: `${GITHUB_RUN_COPY.prompt} Answer in English.` } }),
    );
    await waitForFrame(a.setup, "smallest fix. Answer in English.");
    // Off: the copy is the JSON alone, its text kept.
    await press(a, "up");
    a.setup.mockInput.pressEnter();
    await eventually(() => expect(file.stored()["github.run"]?.enabled).toBe(false));
    await waitForFrame(a.setup, "[off]");
    // Reset to default: the text the app comes with, which the file doesn't keep.
    await press(a, "down");
    await press(a, "down");
    a.setup.mockInput.pressEnter();
    await eventually(() => expect(file.stored()).toEqual({ "github.run": { enabled: false } }));
  });
});

test("Menu → Prompts' Copy chooses which copy's prompt the tab shows, from a list of every provider's", async () => {
  using file = promptsFile({ "sonar.issues": { text: "Mark the false positives." } });
  await withSetup(await mountApp({ commits, width: 120, height: 40 }), async a => {
    await openPrompts(a);
    a.setup.mockInput.pressEnter();
    const list = await waitForFrame(a.setup, "Jenkins · Copy build as JSON");
    for (const name of [
      "Snyk · Copy scan as JSON",
      "Snyk · Copy dependencies as JSON",
      "Sonar · Copy analysis as JSON",
    ])
      expect(list).toContain(name);
    // GitHub's, then Jenkins', Snyk's two and Sonar's issues.
    for (let at = 0; at < 4; at++) await press(a, "down");
    a.setup.mockInput.pressEnter();
    await waitForFrame(a.setup, "Sonar · Copy issues as JSON ▾");
    await waitForFrame(a.setup, "Mark the false positives.");
    expect(a.frame()).not.toContain(SONAR_ISSUES_COPY.prompt.slice(0, 30));
    expect(file.stored()).toEqual({ "sonar.issues": { text: "Mark the false positives." } });
  });
});
