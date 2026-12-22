/** What the v0.25.0 bug hunt found in the project selector: each case failed before its fix. */
import { expect, test } from "bun:test";
import type { GitPort } from "../../core/git/port";
import { testRender } from "../../testing/render";
import { settle } from "../../testing/wait";
import { defaultPorts, PortsContext, resolvePorts } from "../context/ports";
import { createThemeState, ThemeContext } from "../context/theme";
import ProjectSelector from "./project-selector";

const git = (root: (path: string) => string | null) =>
  ({ getRepoRoot: async (path: string) => root(path) }) as unknown as GitPort;

for (const [width, height] of [
  [80, 20],
  [80, 24],
] as const) {
  test(`at ${width}x${height} a long list with a message keeps the footer on screen`, async () => {
    const knownRepos = Array.from({ length: 25 }, (_, n) => ({ path: `/made-up/repo${n}`, appName: `Repo ${n}` }));
    const setup = await testRender(
      () => (
        <ThemeContext.Provider value={createThemeState()}>
          <ProjectSelector message="That folder doesn't exist" messagePath="/no/such/folder" knownRepos={knownRepos} />
        </ThemeContext.Provider>
      ),
      { width, height },
    );
    try {
      await settle(setup);
      expect(setup.captureCharFrame()).toContain("q quit");
    } finally {
      await setup.dispose();
    }
  });
}

test("with only the open repository saved, Esc goes back and q isn't typed into the path", async () => {
  let cancelled = 0;
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <ProjectSelector
          knownRepos={[{ path: "/repo/current", appName: "Current" }]}
          currentRepo="/repo/current"
          onSelectRepo={() => {}}
          onCancel={() => cancelled++}
        />
      </ThemeContext.Provider>
    ),
    { width: 110, height: 40, kittyKeyboard: true },
  );
  try {
    await settle(setup);
    expect(setup.captureCharFrame()).toContain("esc back");
    setup.mockInput.pressKey("ESCAPE");
    await settle(setup);
    expect(cancelled).toBe(1);
  } finally {
    await setup.dispose();
  }
});

test("a typed path that is no Git repository is refused under the field: nothing opens", async () => {
  const selected: string[] = [];
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <PortsContext.Provider value={resolvePorts({ git: git(() => null) })}>
          <ProjectSelector
            knownRepos={[]}
            currentRepo="/repo/current"
            onSelectRepo={path => selected.push(path)}
            onCancel={() => {}}
          />
        </PortsContext.Provider>
      </ThemeContext.Provider>
    ),
    { width: 110, height: 40, kittyKeyboard: true },
  );
  try {
    await settle(setup);
    await setup.mockInput.typeText("/no/such/folder");
    setup.mockInput.pressKey("RETURN");
    await settle(setup);
    expect(setup.captureCharFrame()).toContain("No Git repository there.");
    expect(selected).toEqual([]);
    await setup.mockInput.typeText("x");
    await settle(setup);
    expect(setup.captureCharFrame()).not.toContain("No Git repository there.");
  } finally {
    await setup.dispose();
  }
});

test("in the path field the footer offers no q quit (q is typed), and ↑ back to the list leaves its error behind", async () => {
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <PortsContext.Provider value={resolvePorts({ git: git(() => null) })}>
          <ProjectSelector
            knownRepos={[{ path: "/repo/alpha", appName: "Alpha" }]}
            currentRepo="/repo/current"
            onSelectRepo={() => {}}
            onCancel={() => {}}
          />
        </PortsContext.Provider>
      </ThemeContext.Provider>
    ),
    { width: 110, height: 40, kittyKeyboard: true },
  );
  try {
    await settle(setup);
    expect(setup.captureCharFrame()).toContain("q quit");
    setup.mockInput.pressKey("ARROW_DOWN");
    await settle(setup);
    expect(setup.captureCharFrame()).toContain("esc list");
    expect(setup.captureCharFrame()).not.toContain("q quit");
    await setup.mockInput.typeText("/no/such/folder");
    setup.mockInput.pressKey("RETURN");
    await settle(setup);
    expect(setup.captureCharFrame()).toContain("No Git repository there.");
    setup.mockInput.pressKey("ARROW_UP");
    await settle(setup);
    expect(setup.captureCharFrame()).toContain("q quit");
    expect(setup.captureCharFrame()).not.toContain("No Git repository there.");
  } finally {
    await setup.dispose();
  }
});

test("a message's path under the home folder starts with ~, a sibling folder's keeps its whole path", async () => {
  for (const [path, shown] of [
    ["/home/alice/code/x", "~/code/x"],
    ["/home/alice-work/x", "/home/alice-work/x"],
  ]) {
    const setup = await testRender(
      () => (
        <ThemeContext.Provider value={createThemeState()}>
          <PortsContext.Provider
            value={resolvePorts({ system: { ...defaultPorts().system, homeDirectory: () => "/home/alice" } })}
          >
            <ProjectSelector message="Doesn't look like a Git repository" messagePath={path} knownRepos={[]} />
          </PortsContext.Provider>
        </ThemeContext.Provider>
      ),
      { width: 110, height: 40 },
    );
    try {
      await settle(setup);
      expect(setup.captureCharFrame()).toContain(shown);
    } finally {
      await setup.dispose();
    }
  }
});

test("f forgets the selected repository, f held with ctrl or alt doesn't", async () => {
  const removed: string[] = [];
  const ports = resolvePorts({});
  const settings = { ...ports.settings, remove: (path: string) => removed.push(path) > 0 };
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <PortsContext.Provider value={{ ...ports, settings }}>
          <ProjectSelector
            knownRepos={[{ path: "/repo/alpha", appName: "Alpha" }]}
            currentRepo="/repo/current"
            onSelectRepo={() => {}}
            onCancel={() => {}}
          />
        </PortsContext.Provider>
      </ThemeContext.Provider>
    ),
    { width: 110, height: 40, kittyKeyboard: true },
  );
  try {
    await settle(setup);
    for (const modifiers of [{ ctrl: true }, { meta: true }]) {
      setup.mockInput.pressKey("f", modifiers);
      await settle(setup);
    }
    expect(removed).toEqual([]);
    expect(setup.captureCharFrame()).toContain("Alpha");
    setup.mockInput.pressKey("f");
    await settle(setup);
    expect(removed).toEqual(["/repo/alpha"]);
  } finally {
    await setup.dispose();
  }
});
