import { expect, test } from "bun:test";
import { buildGraph } from "../../core/git/graph";
import type { Commit } from "../../core/git/types";
import { testRender } from "../../testing/render";
import { waitForFrame } from "../../testing/wait";
import { AppStateContext, createAppState } from "../context/state";
import { createThemeState, ThemeContext } from "../context/theme";
import { DetailRefs } from "./detail-refs";
import { type DetailRowsView, InteractiveCommitEntry } from "./detail-rows";
import { HoverTipHost } from "./hover-tip";

const LONG = "feature/a-branch-name-longer-than-thirty-columns";

const commit: Commit = {
  hash: "a".repeat(40),
  shortHash: "aaaaaaa",
  parents: [],
  subject: "Subject",
  body: "",
  author: "Author",
  authorEmail: "author@example.com",
  authorDate: "2026-01-01T00:00:00Z",
  committer: "Author",
  committerEmail: "author@example.com",
  commitDate: "2026-01-01T00:00:00Z",
  refs: [
    { name: "main", type: "branch", isCurrent: true },
    { name: LONG, type: "branch", isCurrent: false },
    { name: "origin/main", type: "remote", isCurrent: false },
    { name: "origin/HEAD", type: "remote", isCurrent: false },
    { name: "v1.0.0", type: "tag", isCurrent: false },
    { name: "v1.1.0", type: "tag", isCurrent: false },
    { name: "v1.2.0", type: "tag", isCurrent: false },
    { name: "v1.3.0", type: "tag", isCurrent: false },
    { name: "v1.4.0", type: "tag", isCurrent: false },
  ],
};

const view: DetailRowsView = {
  mouseEnabled: () => true,
  findItemIndex: () => 0,
  isCursored: () => false,
  highlightBg: () => undefined,
  activate: () => {},
  copiedField: () => null,
  scrolledCopyableText: () => null,
  bannerScroll: () => null,
  getTagForHash: () => null,
};

async function render() {
  const app = createAppState(100, 0, 0);
  const rows = buildGraph([commit]);
  app.actions.setCommits([commit]);
  app.actions.setGraphRows(rows);
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <AppStateContext.Provider value={app}>
          <HoverTipHost>
            <box width={60} flexDirection="column">
              <DetailRefs
                commit={commit}
                row={rows[0] as NonNullable<(typeof rows)[0]>}
                panelWidth={56}
                getTagForHash={() => null}
              />
              <InteractiveCommitEntry
                view={view}
                hash={"b".repeat(40)}
                entryIndex={0}
                type="child"
                branchName={LONG}
                colorIndex={1}
              />
            </box>
          </HoverTipHost>
        </AppStateContext.Provider>
      </ThemeContext.Provider>
    ),
    { width: 80, height: 40, useMouse: true, enableMouseMovement: true },
  );
  await setup.renderOnce();
  return setup;
}

test("the Info tab's branches and tags all show; a long name is cut at 30 columns, whole in its tooltip", async () => {
  const setup = await render();
  try {
    const lines = () => setup.captureCharFrame().split("\n");
    const at = (text: string) => lines().findIndex(line => line.includes(text));
    const hover = async (text: string, row = at(text)) => {
      await setup.mockMouse.moveTo((lines()[row]?.indexOf(text) ?? 0) + 1, row);
      await setup.renderOnce();
    };
    // Branch: every one (locals first, the long one cut at 30 columns), no +N.
    expect(lines()[at("Branch") + 1]).toContain(" main ");
    expect(lines()[at("Branch") + 2]).toContain(" feature/a-branch-name-longer-… ");
    expect(lines()[at("Branch") + 3]).toContain(" origin/main ");
    expect(lines()[at("Branch") + 4]).toContain(" origin/HEAD ");
    // Tags: all five side by side.
    expect(lines()[at("Tags") + 1]).toMatch(/ v1\.0\.0 {3}v1\.1\.0 {3}v1\.2\.0 {3}v1\.3\.0 {3}v1\.4\.0 /);
    expect(setup.captureCharFrame()).not.toMatch(/\+\d/);

    await hover("feature/a-branch-name-longer-…");
    // Its tooltip: on a slow runner a frame later.
    await waitForFrame(setup, `│  ${LONG}  │`);
    // A child's (or parent's) badge is cut the same way, whole under the mouse.
    const child = lines().findIndex(line => line.includes("bbbbbbb"));
    expect(lines()[child]).toContain("feature/a-branch-name-longer-…");
    await setup.mockMouse.moveTo(0, 0);
    await waitForFrame(setup, frame => !frame.includes(`│  ${LONG}  │`));
    await hover("feature/a-branch-name-longer-…", child);
    await waitForFrame(setup, `│  ${LONG}  │`);
  } finally {
    await setup.dispose();
  }
});
