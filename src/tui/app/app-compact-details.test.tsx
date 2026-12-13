import { expect, spyOn, test } from "bun:test";
import { mountApp } from "../../testing/app-harness";
import { makeCommit } from "../../testing/fixtures";
import { withSetup } from "../../testing/ui-harness";
import * as detailDialog from "../components/dialogs/detail-dialog";

const HEAD = makeCommit({ hash: "c".repeat(40), subject: "head commit" });
const DETAILS_HEADER = /Details\s+esc close/;

test("closing compact Details with the mouse leaves detail focus like Esc does", async () => {
  const commits = [
    makeCommit({ hash: "a".repeat(40), parents: ["b".repeat(40)], subject: "head commit" }),
    makeCommit({ hash: "b".repeat(40), subject: "older commit" }),
  ];
  await withSetup(await mountApp({ repo: "/repo/compact-details", width: 110, commits }), async a => {
    await a.key("RETURN");
    expect(a.state.detailFocused()).toBe(true);
    await a.click("esc close");
    expect(a.frame()).not.toContain("esc close");
    expect(a.state.detailFocused()).toBe(false);
    expect(a.frame()).toContain("details");
  });
});

test("compact Details shows why the provider cannot work, since the banner is behind the overlay", async () => {
  await withSetup(
    await mountApp({
      repo: "/repo/compact-details",
      width: 110,
      commits: [makeCommit({ hash: "d".repeat(40), subject: "only commit" })],
    }),
    async a => {
      a.actions.setError("Git remote unreachable.");
      await a.flush();
      await a.key("RETURN");
      const title = a.lineIndex("esc close");
      const banner = a.rows().findIndex((l, i) => i > title && l.includes("Remote unreachable · Git"));
      expect(title).toBeGreaterThanOrEqual(0);
      expect(banner).toBeGreaterThan(title);
    },
  );
});

test("compact Details stay as they were under a dialog opened from them, and come back the same when it closes", async () => {
  let mounts = 0;
  const original = detailDialog.DetailDialog;
  const detail = { ...HEAD, files: [{ path: "src/cart.ts", additions: 3, deletions: 1, status: "M" as const }] };
  await withSetup(
    await mountApp({
      repo: "/repo/compact-details",
      width: 110,
      commits: [HEAD],
      detail,
      extraSpies: () => [
        spyOn(detailDialog, "DetailDialog").mockImplementation(props => {
          mounts++;
          return original(props);
        }),
      ],
    }),
    async a => {
      await a.key("RETURN");
      expect(mounts).toBe(1);
      await a.click("cart.ts");
      expect(a.frame()).not.toMatch(DETAILS_HEADER);
      await a.key("ESCAPE");
      expect(a.frame()).toMatch(DETAILS_HEADER);
      expect(mounts).toBe(1);
    },
  );
});

test("a terminal made narrow keeps a diff opened from the side panel open, and Esc then goes back to the details", async () => {
  const detail = { ...HEAD, files: [{ path: "src/cart.ts", additions: 3, deletions: 1, status: "M" as const }] };
  await withSetup(await mountApp({ repo: "/repo/compact-details", width: 200, commits: [HEAD], detail }), async a => {
    await a.key("RETURN");
    await a.click("cart.ts");
    expect(a.frame()).not.toMatch(DETAILS_HEADER);
    a.setup.resize(110, 40);
    await a.flush();
    await a.flush();
    expect(a.frame()).not.toMatch(DETAILS_HEADER);
    expect(a.state.detailFocused()).toBe(true);
    await a.key("ESCAPE");
    expect(a.frame()).toMatch(DETAILS_HEADER);
  });
});

test("a terminal made narrow under the Menu, opened from the side panel, shows the details again when the Menu closes", async () => {
  await withSetup(await mountApp({ repo: "/repo/compact-details", width: 200, commits: [HEAD] }), async a => {
    await a.key("RETURN");
    expect(a.state.detailFocused()).toBe(true);
    await a.key("m");
    expect(a.frame()).toContain("Menu");
    a.setup.resize(110, 40);
    await a.flush();
    await a.flush();
    expect(a.frame()).not.toMatch(DETAILS_HEADER);
    await a.key("ESCAPE");
    expect(a.frame()).toMatch(DETAILS_HEADER);
    expect(a.state.detailFocused()).toBe(true);
  });
});

test("a folder collapsed in the side panel stays collapsed when the terminal narrows to the dialog and widens back", async () => {
  const detail = {
    ...HEAD,
    files: [
      { path: "src/cart.ts", additions: 3, deletions: 1, status: "M" as const },
      { path: "src/cart.test.ts", additions: 9, deletions: 0, status: "A" as const },
      { path: "README.md", additions: 1, deletions: 0, status: "M" as const },
    ],
  };
  await withSetup(await mountApp({ repo: "/repo/compact-details", width: 200, commits: [HEAD], detail }), async a => {
    await a.key("RETURN");
    await a.click("src/");
    expect(a.frame()).not.toContain("cart.ts");
    a.setup.resize(110, 40);
    await a.flush();
    await a.flush();
    expect(a.frame()).toMatch(DETAILS_HEADER);
    expect(a.frame()).toContain("README.md");
    expect(a.frame()).not.toContain("cart.ts");
    a.setup.resize(200, 40);
    await a.flush();
    await a.flush();
    expect(a.frame()).toContain("README.md");
    expect(a.frame()).not.toContain("cart.ts");
  });
});

test("compact Details of the graph hide while the Dashboard shows, and are there again, focused, back in the graph", async () => {
  await withSetup(
    await mountApp({
      repo: "/repo/compact-dashboard",
      width: 110,
      commits: [makeCommit({ hash: "c".repeat(40), subject: "only commit" })],
    }),
    async a => {
      await a.key("RETURN");
      expect(a.frame()).toMatch(DETAILS_HEADER);
      a.actions.setActiveProviderView("dashboard");
      await a.flush();
      expect(a.frame()).not.toMatch(DETAILS_HEADER);
      expect(a.frame()).toContain("events");
      a.actions.setActiveProviderView("git");
      await a.flush();
      expect(a.frame()).toMatch(DETAILS_HEADER);
      expect(a.state.detailFocused()).toBe(true);
    },
  );
});
