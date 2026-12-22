import { expect, mock, spyOn, test } from "bun:test";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { BoxRenderable, ScrollBoxRenderable, TextRenderable } from "@opentui/core";
import { MouseButtons } from "@opentui/core/testing";
import { createSignal, Show } from "solid-js";
import packageJson from "../../../package.json";
import * as management from "../../adapters/cache/cache-management";
import { providerCacheStore } from "../../adapters/cache/cache-store";
import { encodeBody } from "../../adapters/cache/frames";
import {
  closeProviderCaches,
  DEFAULT_PROVIDER_CACHE_ROOT,
  providerCacheDatabase,
  repositoryIdentity,
  ShaSqliteCache,
} from "../../adapters/cache/sha-sqlite-cache";
import * as config from "../../adapters/settings/config";
import { CACHE_INACTIVITY_MS, type CacheEvictionResult, type CacheRepositorySummary } from "../../core/cache-store";
import { removeFolder } from "../../testing/remove-folder";
import { testRender } from "../../testing/render";
import { descendants, MOUSE_RENDER_OPTS, rgba, screenHelpers, withSetup } from "../../testing/ui-harness";
import { eventually } from "../../testing/wait";
import { createThemeState, ThemeContext } from "../context/theme";
import * as clipboard from "../hooks/use-clipboard";
import { formatGraphDate } from "../utils/date";
import { scrollElementIntoView } from "../utils/scroll";
import { middleTruncateCells } from "../utils/terminal-text";
import CacheScreen from "./cache-screen";
import { LOGO_HEIGHT, LOGO_WIDTH } from "./logo-art";

/** The path as the row shows it: whole when it fits, else cut in its middle to its room. */
const expectPath = (text: TextRenderable, full: string) =>
  expect(text.plainText).toBe(middleTruncateCells(full, text.parent?.width ?? full.length));
const ALPHA = resolve("/repo/cache-alpha");
const BETA = resolve("/repo/cache-beta");
const withoutWhitespace = (value: string) => value.replace(/[\s│]/g, "");

async function fixture(prefix = "codepulse-cache-screen-") {
  const { path: root } = await repositoryIdentity(await mkdtemp(join(tmpdir(), prefix)));
  const seed = async (repoPath: string, provider: string, accessedAt: number, index = 1) => {
    const { hash, path } = await repositoryIdentity(repoPath);
    const store = new ShaSqliteCache<{ sha: string }>({
      root,
      provider,
      isEntry: (value): value is { sha: string } =>
        !!value && typeof value === "object" && "sha" in value && typeof value.sha === "string",
      invalidMessage: "bad test snapshot",
    });
    const sha = index.toString(16).padStart(40, "0");
    await store.write(path, { sha });
    await store.writeLog(path, sha, "job", "offline log");
    const updated = providerCacheDatabase(root)
      .query("UPDATE entries SET accessed_at = ? WHERE provider = ? AND repo_hash = ?")
      .run(accessedAt, provider, hash);
    expect(updated.changes).toBeGreaterThan(0);
    return path;
  };
  const contents = () => ({
    snapshots: providerCacheDatabase(root)
      .query<Record<string, string | number>, []>("SELECT * FROM entries ORDER BY id")
      .all(),
    artifacts: providerCacheDatabase(root).query("SELECT * FROM entry_logs ORDER BY entry_id, log_key").all(),
  });
  return { root, seed, contents, dispose: async () => removeFolder(root, () => closeProviderCaches(root)) };
}

async function screen(
  root: string | undefined,
  currentRepo = ALPHA,
  onEvict?: (repo: CacheRepositorySummary) => Promise<CacheEvictionResult>,
) {
  const theme = createThemeState();
  const [open, setOpen] = createSignal(true);
  const close = mock(() => setOpen(false));
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={theme}>
        <Show when={open()}>
          <CacheScreen store={providerCacheStore(root)} onClose={close} onEvict={onEvict} currentRepo={currentRepo} />
        </Show>
      </ThemeContext.Provider>
    ),
    { ...MOUSE_RENDER_OPTS, width: 90 },
  );
  const s = screenHelpers(setup);
  await s.flush();
  const byId = <T,>(id: string) => descendants(setup.renderer.root).find(node => node.id === id) as T;
  const key = async (name: Parameters<typeof setup.mockInput.pressKey>[0], shift = false) => s.key(name, { shift });
  const row = (repoPath: string) => {
    const group = management.getProviderCacheSummary(root).groups.find(g => g.repoPath === repoPath);
    expect(group).toBeDefined();
    const r = byId<BoxRenderable>(`cache-row-${group?.repoHash}`);
    expect(r).toBeDefined();
    return r;
  };
  const rowPoint = async (repoPath: string) => {
    const selected = row(repoPath);
    scrollElementIntoView(byId<ScrollBoxRenderable>("cache-list"), selected, 0);
    await s.flush();
    return { x: selected.x + 3, y: selected.y };
  };
  const clickRow = async (
    repoPath: string,
    button: typeof MouseButtons.LEFT | typeof MouseButtons.RIGHT = MouseButtons.LEFT,
  ) => {
    await s.click(await rowPoint(repoPath), button);
  };
  const cells = async (repoPath: string) => {
    await rowPoint(repoPath);
    return (row(repoPath).getChildren() as TextRenderable[]).map(text => text.plainText.trim());
  };
  const expectSelected = (label: string) => {
    const card = byId<BoxRenderable>("cache-card");
    const y = s.rows().findIndex((line, index) => index >= card.y && line.includes(label));
    expect(y).toBeGreaterThanOrEqual(0);
    expect(setup.captureSpans().lines[y].spans.find(span => span.text.includes(label))?.fg).toEqual(
      rgba(theme.theme().accent),
    );
  };
  return { ...setup, ...s, theme: theme.theme(), close, byId, key, row, rowPoint, clickRow, cells, expectSelected };
}

test("compact app rows aggregate all providers; selected reset reaches every provider and preserves selection", async () => {
  const data = await fixture();
  const now = Date.now();
  await data.seed(ALPHA, "github-actions", now - CACHE_INACTIVITY_MS - 5000);
  await data.seed(BETA, "future/provider", now - CACHE_INACTIVITY_MS - 4500);
  await data.seed(ALPHA, "jenkins", now - CACHE_INACTIVITY_MS - 4000);
  await data.seed(ALPHA, "snyk", now - CACHE_INACTIVITY_MS - 3000);
  await data.seed(ALPHA, "openshift", now - CACHE_INACTIVITY_MS - 2000);
  const before = management.getProviderCacheSummary(data.root);
  const contents = data.contents();
  try {
    await withSetup(await screen(data.root), async setup => {
      const fullscreen = setup.renderer.root.getChildren()[0];
      expect({ x: fullscreen.x, y: fullscreen.y, width: fullscreen.width, height: fullscreen.height }).toEqual({
        x: 0,
        y: 0,
        width: 90,
        height: 30,
      });
      const card = setup.byId<BoxRenderable>("cache-card");
      expect(card.width).toBe(LOGO_WIDTH);
      expect(card.height).toBe(10);
      expect(Math.abs(card.x * 2 + card.width - fullscreen.width)).toBeLessThanOrEqual(1);
      expect(card.border).toEqual(["left"]);
      expect(card.borderColor).toEqual(rgba(setup.theme.accent));
      expect(card.backgroundColor).toEqual(rgba(setup.theme.background));
      expect(card.y).toBeGreaterThanOrEqual(LOGO_HEIGHT + 2);
      expect(setup.frame()).toContain("██████");
      expect(setup.point(`v${packageJson.version}`).y).toBe(card.y + card.height - 2);
      expect(setup.point(`v${packageJson.version}`).x).toBeGreaterThan(card.x + card.width - 12);
      expect(setup.point(`v${packageJson.version}`).y).toBe(setup.row(ALPHA).y + 2);
      expect(withoutWhitespace(setup.rows()[setup.point(`v${packageJson.version}`).y - 1])).toBe("");
      expect(setup.point("esc back").y).toBeGreaterThanOrEqual(card.y + card.height + 1);
      expect(setup.point("cache-beta").y).toBeLessThan(setup.point("cache-alpha (current)").y);
      expect(descendants(fullscreen).filter(node => node.id.startsWith("cache-row-"))).toHaveLength(2);
      const bytes = before.groups
        .filter(g => g.repoPath === ALPHA)
        .reduce((t, g) => t + g.payloadBytes + g.artifactBytes, 0);
      expect(await setup.cells(ALPHA)).toEqual(["cache-alpha (current)", `${(bytes / 1024).toFixed(1)} KB · Due now`]);
      for (const absent of [
        "Global Cache",
        "Provider",
        "Count",
        "Last access",
        "Cleanup eligible",
        "Physical database",
        "Working files",
        "Artifacts",
        "GitHub",
        "Jenkins",
        "future/provider",
        "Repositories",
        "tab",
        "↑",
        "↓",
        ALPHA,
      ])
        expect(setup.frame()).not.toContain(absent);
      expect(descendants(fullscreen).some(node => node.id === "cache-details")).toBe(false);
      expect(setup.frame()).toContain("enter copy");
      await setup.keys("r", "e");
      expect(setup.frame()).not.toContain("enter confirm");
      expect(data.contents()).toEqual(contents);
      await setup.clickRow(BETA);
      for (const s of ["r reset", "a reset all", "e evict", "q quit"]) expect(setup.frame()).toContain(s);
      for (const s of ["reset 90 days", "Shift+r"]) expect(setup.frame()).not.toContain(s);
      setup.expectSelected("cache-beta");
      await setup.key("TAB");
      setup.expectSelected("cache-beta");
      expect(setup.frame()).not.toContain("confirm");
      await setup.key("ARROW_DOWN");
      setup.expectSelected("cache-alpha");
      await setup.key("k");
      setup.expectSelected("cache-beta");
      await setup.keys("j", "ARROW_UP");
      await setup.clickRow(ALPHA, MouseButtons.RIGHT);
      setup.expectSelected("cache-beta");
      const alpha = await setup.rowPoint(ALPHA);
      await setup.move();
      await setup.move(alpha);
      // The hover shows: on a slow runner a frame later.
      await eventually(async () => {
        await setup.flush();
        expect(setup.captureSpans().lines[alpha.y].spans.find(span => span.text.includes("cache-alpha"))?.bg).toEqual(
          rgba(setup.theme.backgroundElement),
        );
      });
      await setup.clickRow(ALPHA);
      setup.expectSelected("cache-alpha");
      expect(data.contents()).toEqual(contents);
      const started = Date.now();
      await setup.click("r reset");
      expect(setup.frame()).toContain("Reset cache-alpha?");
      await setup.click("enter confirm");
      const after = management.getProviderCacheSummary(data.root);
      for (const group of after.groups.filter(g => g.repoPath === ALPHA)) {
        expect(group.cleanupAt).toBeGreaterThanOrEqual(started + CACHE_INACTIVITY_MS);
        expect(group.lastAccessed).toBe(before.groups.find(old => old.provider === group.provider)?.lastAccessed ?? 0);
      }
      expect(after.groups.find(g => g.repoPath === BETA)).toEqual(before.groups.find(g => g.repoPath === BETA));
      expect(data.contents().artifacts).toEqual(contents.artifacts);
      setup.expectSelected("cache-alpha");
      expect(setup.frame()).not.toContain("Repository timer reset");
      expect(setup.frame()).not.toContain("Cleanup:");
      expect(card.height).toBe(10);
      expect(setup.frame()).toContain(
        formatGraphDate(new Date(after.groups.find(g => g.provider === "jenkins")?.cleanupAt ?? 0).toISOString()),
      );
      await setup.keys("r", "RETURN");
      setup.expectSelected("cache-alpha");
      expect(card.height).toBe(10);
      const beforeEviction = data.contents();
      await setup.key("e");
      expect(setup.frame()).toContain("Evict cache-alpha?");
      expect(setup.frame()).toContain(ALPHA);
      expect(setup.frame()).not.toContain("a reset all");
      await setup.keys("j", "g", "r", "e");
      await setup.clickRow(BETA);
      setup.expectSelected("cache-alpha");
      await setup.key("ESCAPE");
      expect(setup.close).not.toHaveBeenCalled();
      expect(data.contents()).toEqual(beforeEviction);
      await setup.click("e evict");
      await setup.click("enter confirm", MouseButtons.RIGHT);
      expect(data.contents()).toEqual(beforeEviction);
      await setup.click("enter confirm");
      expect(management.getProviderCacheSummary(data.root).groups.map(g => g.repoPath)).toEqual([BETA]);
      expect(data.contents().snapshots).toEqual(beforeEviction.snapshots.filter(s => s.repo_path === BETA));
      expect(withoutWhitespace(setup.frame())).toContain("Evicted4snapshotsand4artifacts.");
      setup.expectSelected("cache-beta");
      await setup.click("esc back", MouseButtons.RIGHT);
      expect(setup.close).not.toHaveBeenCalled();
      await setup.click("esc back");
      expect(setup.close).toHaveBeenCalledTimes(1);
    });
  } finally {
    await data.dispose();
  }
});

test("repo info is muted and right-aligned; KB includes all provider payloads and UTF-8 logs, not other repos", async () => {
  const data = await fixture();
  const now = Date.now();
  await data.seed(ALPHA, "github-actions", now - 6000);
  await data.seed(ALPHA, "jenkins", now - 4000);
  await data.seed(BETA, "jenkins", now - 2000);
  const log = encodeBody("界".repeat(400));
  providerCacheDatabase(data.root)
    .query("UPDATE entry_logs SET body = ?, bytes = ? WHERE entry_id IN (SELECT id FROM entries WHERE repo_path = ?)")
    .run(log, log.length, ALPHA);
  const before = data.contents();
  const bytes = before.snapshots
    .filter(s => s.repo_path === ALPHA)
    .reduce((t, s) => t + Number(s.body_bytes), 2 * log.length);
  const deadline = management.getProviderCacheSummary(data.root).groups.find(g => g.repoPath === ALPHA)?.cleanupAt;
  expect(deadline).toBeDefined();
  const info = `${(bytes / 1024).toFixed(1)} KB · ${formatGraphDate(new Date(deadline ?? 0).toISOString())}`;
  const known = spyOn(config, "getKnownRepoInfos").mockReturnValue([
    { path: ALPHA, appName: "A very long application name that must truncate before its cache info" },
  ]);
  try {
    await withSetup(await screen(data.root), async setup => {
      await setup.clickRow(ALPHA);
      for (const width of [90, 70, 40]) {
        setup.resize(width, 18);
        await setup.flush();
        await setup.rowPoint(ALPHA);
        const row = setup.row(ALPHA);
        const [label, metadata] = row.getChildren() as TextRenderable[];
        expect(label.fg).toEqual(rgba(setup.theme.accent));
        expect(metadata.fg).toEqual(rgba(setup.theme.foregroundMuted));
        expect(metadata.plainText.trim()).toBe(info);
        expect(metadata.x + metadata.width).toBe(row.x + row.width - 4);
        expect(metadata.x + metadata.width).toBe(
          setup.point(`v${packageJson.version}`).x - 1 + `v${packageJson.version}`.length,
        );
        expect(label.x + label.width).toBeLessThanOrEqual(metadata.x);
        const line = setup.rows()[row.y];
        expect(line).toContain(info);
        expect(line).not.toContain("ago");
      }
      expect(data.contents()).toEqual(before);
    });
  } finally {
    known.mockRestore();
    await data.dispose();
  }
});

test("A repository's row can be dragged over to copy its name and its size", async () => {
  const data = await fixture();
  await data.seed(ALPHA, "jenkins", Date.now());
  try {
    await withSetup(await screen(data.root), async setup => {
      const { y } = await setup.rowPoint(ALPHA);
      const row = setup.row(ALPHA);
      await setup.mockMouse.drag(row.x + 4, y, row.x + row.width - 5, y);
      await setup.flush();
      const selected = setup.renderer.getSelection()?.getSelectedText() ?? "";
      expect(selected).toContain("cache-alpha");
      expect(selected).toContain("KB");
    });
  } finally {
    await data.dispose();
  }
});

test("General shows only Cache data, selectable and copyable even when its path is clipped and spaced", async () => {
  const data = await fixture("codepulse cache screen with spaces ");
  const root = join(data.root, "long cache directory ".repeat(5));
  await mkdir(root);
  const [copied, setCopied] = createSignal<string | null>(null);
  const copy = mock((_text: string, id: string) => setCopied(id));
  const clipboardSpy = spyOn(clipboard, "useClipboard").mockImplementation(<T extends string>() => ({
    copiedId: () => copied() as T | null,
    copyToClipboard: copy,
  }));
  try {
    await withSetup(await screen(root), async setup => {
      const nodes = descendants(setup.renderer.root);
      const header = setup.byId<BoxRenderable>("cache-general").getChildren()[0] as TextRenderable;
      expect(header.selectable).toBe(false);
      expect(header.fg).toEqual(rgba(setup.theme.accent));
      for (const s of ["General", "enter copy", "a reset all"]) expect(setup.frame()).toContain(s);
      expect(setup.frame()).not.toContain("e evict");
      expect(setup.frame()).not.toMatch(/(?:^|\s)r reset(?:\s|$)/);
      expect(nodes.filter(node => node.id.startsWith("cache-file-") && !node.id.endsWith("-path"))).toHaveLength(1);
      expect(setup.frame()).not.toContain("cache.sqlite-wal");
      expect(setup.frame()).not.toContain("cache.sqlite-shm");
      const row = setup.byId<BoxRenderable>("cache-file-cache.sqlite");
      const name = row.getChildren()[0] as TextRenderable;
      const path = setup.byId<TextRenderable>("cache-file-cache.sqlite-path");
      expect(name.plainText).toBe("Cache data");
      expect(name.selectable).toBe(true);
      expect(path.selectable).toBe(true);
      // Too long for its room: cut in its middle with one `…`, its start and its file kept.
      expectPath(path, join(root, "cache.sqlite"));
      expect(path.plainText).toContain("…");
      expect(path.plainText).toEndWith("cache.sqlite");
      setup.expectSelected("Cache data");
      await setup.click("Cache data", MouseButtons.RIGHT);
      setup.expectSelected("Cache data");
      await setup.click("General");
      setup.expectSelected("Cache data");
      await setup.keys("k", "j");
      setup.expectSelected("Cache data");
      await setup.click("Cache data");
      setup.expectSelected("Cache data");
      expect(copy).not.toHaveBeenCalled();
      await setup.keys("r", "e");
      expect(setup.frame()).not.toContain("confirm");
      await setup.key("RETURN");
      expect(copy).toHaveBeenCalledTimes(1);
      expect(copy).toHaveBeenLastCalledWith(join(root, "cache.sqlite"), "cache-file-cache.sqlite");
      expect(setup.frame()).toContain("✓ copied");
      const copiedBadge = row.getChildren()[2] as TextRenderable;
      expect(copiedBadge.plainText).toBe(" ✓ copied ");
      expect(copiedBadge.fg).toEqual(rgba(setup.theme.background));
      expect(copiedBadge.bg).toEqual(rgba(setup.theme.primary));
      expect(copiedBadge.selectable).toBe(false);
      await setup.click({ x: path.x + 1, y: path.y }, MouseButtons.RIGHT);
      expect(copy).toHaveBeenCalledTimes(1);
      setup.expectSelected("Cache data");
      await setup.click({ x: path.x + 1, y: path.y });
      expect(copy).toHaveBeenCalledTimes(2);
      expect(copy).toHaveBeenLastCalledWith(join(root, "cache.sqlite"), "cache-file-cache.sqlite");
      setup.expectSelected("Cache data");
      await setup.mockMouse.drag(path.x + 1, path.y, path.x + 8, path.y);
      await setup.flush();
      expect(setup.renderer.getSelection()?.getSelectedText().length).toBeGreaterThan(0);
      // A drag copies the text it went over (the app's own copy), not the whole path as a click does.
      expect(copy).toHaveBeenCalledTimes(2);
      await setup.click("enter copy");
      expect(copy).toHaveBeenCalledTimes(3);
      expect(copy).toHaveBeenLastCalledWith(join(root, "cache.sqlite"), "cache-file-cache.sqlite");
    });
  } finally {
    clipboardSpy.mockRestore();
    await data.dispose();
  }
});

test("async selected-repo eviction freezes the clone identity, blocks duplicate submits, reports errors and permits quit", async () => {
  const data = await fixture();
  const alphaPath = resolve("/repo/with a shared and unusually long parent directory/clone-one");
  const betaPath = resolve("/repo/with a shared and unusually long parent directory/clone-two");
  await data.seed(alphaPath, "jenkins", Date.now() - 6000);
  await data.seed(alphaPath, "snyk", Date.now() - 4000);
  await data.seed(betaPath, "jenkins", Date.now() - 2000);
  const before = data.contents();
  const known = spyOn(config, "getKnownRepoInfos").mockReturnValue([
    { path: alphaPath, appName: "Shared app" },
    { path: betaPath, appName: "Shared app" },
  ]);
  let pending = Promise.withResolvers<CacheEvictionResult>();
  const evict = mock((_repo: CacheRepositorySummary) => pending.promise);
  const setup = await screen(data.root, alphaPath, evict);
  const destroy = spyOn(setup.renderer, "destroy").mockImplementation(() => {});
  try {
    await setup.clickRow(alphaPath);
    await setup.key("e");
    expect(setup.frame()).toContain("Evict Shared app?");
    expect(withoutWhitespace(setup.frame())).toContain(withoutWhitespace(alphaPath));
    expect(withoutWhitespace(setup.frame())).not.toContain(withoutWhitespace(betaPath));
    for (const [width, height] of [
      [70, 18],
      [60, 12],
      [90, 30],
    ]) {
      setup.resize(width, height);
      await setup.flush();
      expect(withoutWhitespace(setup.frame())).toContain(withoutWhitespace(alphaPath));
      expect(setup.frame()).toContain("q quit");
      const card = setup.byId<BoxRenderable>("cache-card");
      expect(card.y + card.height).toBeLessThanOrEqual(height - 2);
    }
    await setup.clickRow(betaPath);
    await setup.keys("j", "RETURN");
    expect(evict).toHaveBeenCalledTimes(1);
    const target = evict.mock.calls[0][0];
    expect(target).toMatchObject({ repoPath: alphaPath, snapshotCount: 2 });
    await setup.keys("RETURN", "e", "r", "j", "ESCAPE");
    await setup.click("enter confirm");
    await setup.click("esc cancel");
    await setup.clickRow(betaPath);
    expect(evict).toHaveBeenCalledTimes(1);
    expect(setup.close).not.toHaveBeenCalled();
    expect(withoutWhitespace(setup.frame())).toContain(withoutWhitespace(alphaPath));
    await setup.key("q");
    await setup.click("q quit");
    expect(destroy).toHaveBeenCalledTimes(2);
    pending.reject(new Error("database is locked"));
    await setup.flush();
    expect(setup.frame()).toMatch(/Eviction failed\s*\n.*database is locked/);
    expect(setup.frame()).not.toContain("Evicted");
    expect(setup.frame()).not.toContain("enter confirm");
    expect(data.contents()).toEqual(before);
    expect((setup.row(alphaPath).getChildren()[0] as TextRenderable).fg).toEqual(rgba(setup.theme.accent));
    pending = Promise.withResolvers<CacheEvictionResult>();
    await setup.keys("e", "RETURN");
    expect(evict).toHaveBeenCalledTimes(2);
    expect(evict.mock.calls[1][0]).toEqual(target);
    pending.resolve(management.evictRepositoryCache(target.repoHash, data.root));
    await setup.flush();
    expect(withoutWhitespace(setup.frame())).toContain("Evicted2snapshotsand2artifacts.");
    expect(setup.frame()).not.toContain("Eviction failed");
    expect(management.getProviderCacheSummary(data.root).groups.map(g => g.repoPath)).toEqual([betaPath]);
    expect(data.contents().snapshots).toEqual(before.snapshots.filter(s => s.repo_path === betaPath));
    expect((setup.row(betaPath).getChildren()[0] as TextRenderable).fg).toEqual(rgba(setup.theme.accent));
    expect(
      descendants(setup.renderer.root).filter(n => n.id.startsWith("cache-file-") && !n.id.endsWith("-path")),
    ).toHaveLength(1);
  } finally {
    destroy.mockRestore();
    known.mockRestore();
    await setup.dispose();
    await data.dispose();
  }
});

test("actual groups sort alphabetically, ungrouped last; app names break access ties and cached sizes sum", async () => {
  const data = await fixture("codepulse cache screen ");
  const now = Date.now();
  await data.seed(ALPHA, "github-actions", now - CACHE_INACTIVITY_MS - 5000);
  await data.seed(ALPHA, "jenkins", now - CACHE_INACTIVITY_MS - 4000);
  await data.seed(ALPHA, "jenkins", now - CACHE_INACTIVITY_MS - 4000, 2);
  const spacedRepo = await data.seed(join(data.root, "repo with spaces"), "jenkins", now - 6000);
  await data.seed(BETA, "jenkins", now - 6000);
  const fallback = await data.seed(resolve("/repo/fallback"), "snyk", now - 7000);
  const known = spyOn(config, "getKnownRepoInfos").mockReturnValue([
    { path: ALPHA, appName: " Alpha ", group: " Z Team " },
    { path: BETA, appName: "Bravo", group: "A Team" },
    { path: spacedRepo, appName: " ", group: "A Team" },
  ]);
  const before = data.contents();
  try {
    await withSetup(await screen(data.root), async setup => {
      expect(known).toHaveBeenCalledTimes(1);
      const groupsBefore = management.getProviderCacheSummary(data.root).groups;
      const bytes = groupsBefore
        .filter(g => g.repoPath === ALPHA)
        .reduce((t, g) => t + g.payloadBytes + g.artifactBytes, 0);
      expect(await setup.cells(ALPHA)).toEqual(["Alpha (current)", `${(bytes / 1024).toFixed(1)} KB · Due now`]);
      const future = groupsBefore.find(g => g.repoPath === spacedRepo);
      expect(future).toBeDefined();
      expect(await setup.cells(spacedRepo)).toEqual([
        "repo with spaces",
        `${(((future?.payloadBytes ?? 0) + (future?.artifactBytes ?? 0)) / 1024).toFixed(1)} KB · ${formatGraphDate(new Date(future?.cleanupAt ?? 0).toISOString())}`,
      ]);
      expect(setup.row(ALPHA).getChildren()).toHaveLength(2);
      const nodes = descendants(setup.renderer.root);
      expect(nodes.filter(n => n.id.startsWith("cache-group-")).map(n => n.id)).toEqual([
        "cache-group-A Team",
        "cache-group-Z Team",
        "cache-group-ungrouped",
      ]);
      expect(setup.row(BETA).y).toBeLessThan(setup.row(spacedRepo).y);
      expect(setup.row(spacedRepo).y).toBeLessThan(setup.row(ALPHA).y);
      expect(setup.row(ALPHA).y).toBeLessThan(setup.row(fallback).y);
      for (const node of nodes.filter(n => n.id.startsWith("cache-group-") || n.id.startsWith("cache-spacer-"))) {
        expect((node.getChildren()[0] as TextRenderable).selectable).toBe(false);
      }
      await setup.clickRow(spacedRepo);
      setup.expectSelected("repo with spaces");
      expect(setup.frame()).not.toContain(data.root);
      expect(setup.frame()).not.toContain(spacedRepo);
      expect(data.contents()).toEqual(before);
      await setup.key("g");
      setup.expectSelected("Cache data");
      await setup.key("j");
      setup.expectSelected("Bravo");
      await setup.key("k");
      setup.expectSelected("Cache data");
    });
  } finally {
    known.mockRestore();
    await data.dispose();
  }
});

test("a confirms repository count, cancels safely, survives resize, and resets without deleting data", async () => {
  const data = await fixture();
  await data.seed(ALPHA, "github-actions", Date.now() - 6000);
  await data.seed(ALPHA, "jenkins", Date.now() - 4000);
  await data.seed(BETA, "snyk", Date.now() - 2000);
  const before = management.getProviderCacheSummary(data.root);
  const contents = data.contents();
  try {
    await withSetup(await screen(data.root), async setup => {
      await setup.clickRow(ALPHA);
      await setup.key("a");
      for (const s of [
        "Reset all inactivity timers?",
        "2 repositories start a new 90-day period.",
        "Nothing is deleted.",
        "enter confirm",
      ])
        expect(setup.frame()).toContain(s);
      const card = setup.byId<BoxRenderable>("cache-card");
      expect(card.height).toBe(10);
      await setup.keys("e", "TAB", "j", "r", "g");
      await setup.clickRow(BETA);
      setup.expectSelected("cache-alpha");
      for (const [width, height] of [
        [80, 24],
        [70, 18],
        [90, 30],
      ]) {
        setup.resize(width, height);
        await setup.flush();
        expect(setup.frame()).toContain("Reset all inactivity timers?");
        expect(setup.frame()).toContain("q quit");
      }
      await setup.key("ESCAPE");
      expect(setup.close).not.toHaveBeenCalled();
      expect(card.height).toBe(10);
      expect(data.contents()).toEqual(contents);
      await setup.click("a reset all");
      await setup.click("esc cancel");
      expect(data.contents()).toEqual(contents);
      await setup.click("a reset all");
      await setup.click("enter confirm", MouseButtons.RIGHT);
      expect(data.contents()).toEqual(contents);
      const started = Date.now();
      await setup.key("RETURN");
      const after = management.getProviderCacheSummary(data.root);
      expect(after.groups).toHaveLength(3);
      expect(after.groups.every(g => g.cleanupAt >= started + CACHE_INACTIVITY_MS)).toBe(true);
      expect(after.groups.map(g => g.lastAccessed)).toEqual(before.groups.map(g => g.lastAccessed));
      expect(data.contents().artifacts).toEqual(contents.artifacts);
      expect(data.contents().snapshots.map(({ cleanup_reset_at, ...s }) => s)).toEqual(
        contents.snapshots.map(({ cleanup_reset_at, ...s }) => s),
      );
      expect(setup.frame()).not.toContain("Reset 2 repository timers");
      expect(setup.frame()).not.toContain("Nothing deleted");
      expect(card.height).toBe(10);
      const date = formatGraphDate(new Date(after.groups[0].cleanupAt).toISOString());
      expect((await setup.cells(ALPHA))[1]).toEndWith(` · ${date}`);
      expect((await setup.cells(BETA))[1]).toEndWith(` · ${date}`);
      await setup.key("RETURN");
      expect(management.getProviderCacheSummary(data.root).groups).toEqual(after.groups);
      await setup.click("Cache data");
      await setup.click("a reset all");
      await setup.click("enter confirm");
      expect(setup.frame()).not.toContain("enter confirm");
      setup.expectSelected("Cache data");
      await setup.key("ESCAPE");
    });
  } finally {
    await data.dispose();
  }
});

test("q and its mouse footer quit normally and during confirmation without resetting timers", async () => {
  const data = await fixture();
  await data.seed(ALPHA, "jenkins", Date.now() - 6000);
  const before = data.contents();
  const setup = await screen(data.root);
  const destroy = spyOn(setup.renderer, "destroy").mockImplementation(() => {});
  try {
    await setup.click("q quit", MouseButtons.RIGHT);
    expect(destroy).not.toHaveBeenCalled();
    await setup.key("q");
    expect(destroy).toHaveBeenCalledTimes(1);
    await setup.click("q quit");
    expect(destroy).toHaveBeenCalledTimes(2);
    await setup.keys("a", "q");
    expect(destroy).toHaveBeenCalledTimes(3);
    expect(setup.frame()).toContain("enter confirm");
    await setup.click("q quit");
    expect(destroy).toHaveBeenCalledTimes(4);
    expect(setup.close).not.toHaveBeenCalled();
    expect(data.contents()).toEqual(before);
  } finally {
    destroy.mockRestore();
    await setup.dispose();
    await data.dispose();
  }
});

test("repository and reset-all errors stay visible without success or deletion", async () => {
  const data = await fixture();
  await data.seed(ALPHA, "snyk", Date.now() - 6000);
  const before = data.contents();
  const reset = spyOn(management, "resetRepositoryCacheTimer").mockImplementation(() => {
    throw new Error("database is locked");
  });
  const all = spyOn(management, "resetAllCacheTimers").mockImplementation(() => {
    throw new Error("database is locked");
  });
  try {
    await withSetup(await screen(data.root), async setup => {
      await setup.clickRow(ALPHA);
      await setup.keys("r", "RETURN");
      expect(setup.frame()).toMatch(/Reset failed\s*\n.*database is locked/);
      const spanAt = (text: string) =>
        setup.captureSpans().lines[setup.point(text).y].spans.find(span => span.text.includes(text));
      expect(setup.byId<BoxRenderable>("cache-message").borderColor).toEqual(rgba(setup.theme.error));
      expect(spanAt("Reset failed")?.fg).toEqual(rgba(setup.theme.foreground));
      expect(spanAt("database is locked")?.fg).toEqual(rgba(setup.theme.foregroundMuted));
      expect(setup.frame()).not.toContain("Repository timer reset");
      await setup.keys("a", "RETURN");
      expect(setup.frame()).toContain("Action failed");
      expect(setup.frame()).not.toContain("Nothing deleted");
      expect(data.contents()).toEqual(before);
    });
  } finally {
    reset.mockRestore();
    all.mockRestore();
    await data.dispose();
  }
});

test("empty and corrupt databases are safe; an injected root never inspects or changes another root", async () => {
  const data = await fixture();
  const other = await fixture();
  await other.seed(resolve("/repo/not-visible"), "jenkins", Date.now() - 6000);
  const before = other.contents();
  try {
    await withSetup(await screen(data.root), async setup => {
      expect(setup.frame()).toContain("No cached provider data");
      expect(setup.byId<BoxRenderable>("cache-card").height).toBe(7);
      await setup.keys("j", "k", "r", "e", "TAB", "a");
      expect(setup.frame()).not.toContain("confirm");
      expect(setup.frame()).not.toContain("not-visible");
      expect(other.contents()).toEqual(before);
      await setup.key("ESCAPE");
    });
  } finally {
    await data.dispose();
    await other.dispose();
  }
  const invalid = await fixture();
  await writeFile(join(invalid.root, "cache.sqlite"), "not a SQLite database");
  try {
    await withSetup(await screen(invalid.root), async broken => {
      expect(broken.frame()).toContain("Cache error");
      expect(broken.frame()).toContain("Cache unavailable");
      expectPath(broken.byId<TextRenderable>("cache-file-cache.sqlite-path"), join(invalid.root, "cache.sqlite"));
      await broken.keys("e", "r");
      expect(broken.frame()).not.toContain("Repository timer reset");
      await broken.key("ESCAPE");
      expect(broken.close).toHaveBeenCalledTimes(1);
    });
  } finally {
    await invalid.dispose();
  }
  const summary = spyOn(management, "getProviderCacheSummary").mockImplementation(() => {
    throw new Error("cannot inspect cache");
  });
  try {
    await withSetup(await screen(undefined), async fallback => {
      expectPath(
        fallback.byId<TextRenderable>("cache-file-cache.sqlite-path"),
        join(resolve(DEFAULT_PROVIDER_CACHE_ROOT), "cache.sqlite"),
      );
      expect(fallback.frame()).toMatch(/Cache error\s*\n.*cannot inspect cache/);
    });
  } finally {
    summary.mockRestore();
  }
});

test("long lists scroll by wheel, pages, arrows, j/k and g/G; resize keeps scope, selection and footer", async () => {
  const data = await fixture();
  for (let i = 0; i < 35; i++)
    await data.seed(
      resolve(`/repo/cache-scroll-${String(i).padStart(2, "0")}`),
      "jenkins",
      Date.now() - 40000 + i * 1000,
    );
  const before = data.contents();
  try {
    await withSetup(await screen(data.root), async setup => {
      const list = setup.byId<ScrollBoxRenderable>("cache-list");
      await setup.mockMouse.scroll(list.x + 4, list.y + 2, "down");
      await setup.flush();
      expect(list.scrollTop).toBeGreaterThan(0);
      await setup.key("g", true);
      setup.expectSelected("cache-scroll-34");
      expect(list.scrollTop).toBeGreaterThan(0);
      await setup.key("g");
      setup.expectSelected("Cache data");
      await setup.key("\u001b[6~");
      expect(setup.frame()).not.toContain("Cache data");
      await setup.key("\u001b[5~");
      setup.expectSelected("Cache data");
      await setup.key("j", true);
      setup.expectSelected("cache-scroll-09");
      await setup.key("k", true);
      setup.expectSelected("Cache data");
      await setup.key("ARROW_DOWN");
      setup.expectSelected("cache-scroll-00");
      await setup.key("ARROW_UP");
      setup.expectSelected("Cache data");
      await setup.clickRow(resolve("/repo/cache-scroll-00"));
      for (const [width, height] of [
        [90, 30],
        [70, 18],
        [60, 12],
      ]) {
        setup.resize(width, height);
        await setup.flush();
        expect(setup.frame()).toContain("esc back");
        expect(setup.frame()).toContain("q quit");
        const root = setup.renderer.root.getChildren()[0];
        expect(root.width).toBe(width);
        expect(root.height).toBe(height);
        expect(list.y + list.height).toBeLessThanOrEqual(height);
      }
      setup.resize(90, 30);
      await setup.flush();
      setup.expectSelected("cache-scroll-00");
      expect(data.contents()).toEqual(before);
    });
  } finally {
    await data.dispose();
  }
});

test("same-named repositories show the path part that tells them apart, like in the repository selector", async () => {
  const data = await fixture();
  const now = Date.now();
  await data.seed(ALPHA, "github-actions", now - 4000);
  await data.seed(BETA, "github-actions", now - 2000);
  const known = spyOn(config, "getKnownRepoInfos").mockReturnValue([
    { path: ALPHA, appName: "service" },
    { path: BETA, appName: "service" },
  ]);
  try {
    await withSetup(await screen(data.root), async setup => {
      const rows = setup.rows().filter(line => line.includes("service"));
      expect(rows).toHaveLength(2);
      expect(rows[0]).not.toBe(rows[1]);
    });
  } finally {
    known.mockRestore();
    await data.dispose();
  }
});

test("the card keeps the repository switcher's height, and a confirmation is a message box above it", async () => {
  const data = await fixture();
  const now = Date.now();
  for (let i = 0; i < 20; i++)
    await data.seed(resolve(`/repo/many-${String(i).padStart(2, "0")}`), "github-actions", now - 1000 - i, i + 1);
  try {
    await withSetup(await screen(data.root), async setup => {
      setup.resize(90, 60);
      await setup.flush();
      const card = setup.byId<BoxRenderable>("cache-card");
      expect(card.height).toBe(20);
      expect(setup.frame()).toContain("a reset all");
      await setup.key("a");
      expect(setup.frame()).toContain("Reset all inactivity timers?");
      const message = setup.byId<BoxRenderable>("cache-message");
      expect(message).toBeDefined();
      expect(message.border).toEqual(["left"]);
      expect(message.borderColor).toEqual(rgba(setup.theme.warning));
      expect(message.y + message.height).toBeLessThanOrEqual(card.y);
      expect(card.height).toBe(20);
      await setup.key("ESCAPE");
      expect(setup.frame()).not.toContain("Reset all inactivity timers?");
    });
  } finally {
    await data.dispose();
  }
});

test("a confirmation leaves the card where it was, and a long path's confirmation fits a small screen", async () => {
  const data = await fixture();
  const now = Date.now();
  const long = resolve(`/repo/${"a-very-long-folder-name/".repeat(6)}repository`);
  await data.seed(long, "github-actions", now - 1000, 1);
  for (let i = 0; i < 6; i++)
    await data.seed(resolve(`/repo/many-${String(i).padStart(2, "0")}`), "github-actions", now - 2000 - i, i + 2);
  try {
    await withSetup(
      await screen(data.root, ALPHA, async () => ({ snapshotCount: 0, artifactCount: 0 })),
      async setup => {
        setup.resize(90, 60);
        await setup.flush();
        const card = setup.byId<BoxRenderable>("cache-card");
        const top = card.y;
        await setup.key("g", true);
        await setup.key("e");
        await setup.flush();
        expect(setup.frame()).toContain("enter confirm");
        expect(card.y).toBe(top);
        await setup.key("ESCAPE");
        await setup.flush();
        expect(card.y).toBe(top);

        setup.resize(80, 20);
        await setup.flush();
        await setup.key("g", true);
        await setup.key("e");
        await setup.flush();
        expect(setup.frame()).toContain("enter confirm");
        const message = setup.byId<BoxRenderable>("cache-message");
        expect(message.y).toBeGreaterThanOrEqual(0);
        expect(message.y + message.height).toBeLessThanOrEqual(setup.byId<BoxRenderable>("cache-card").y);
      },
    );
  } finally {
    await data.dispose();
  }
});

test("r asks before resetting one repository, and a reset keeps the list scrolled where it was", async () => {
  const data = await fixture();
  const now = Date.now();
  for (let i = 0; i < 20; i++)
    await data.seed(resolve(`/repo/many-${String(i).padStart(2, "0")}`), "github-actions", now - 1000 - i, i + 1);
  try {
    await withSetup(await screen(data.root), async setup => {
      setup.resize(90, 60);
      await setup.flush();
      const list = setup.byId<ScrollBoxRenderable>("cache-list");
      await setup.key("g", true);
      const scrolled = list.scrollTop;
      expect(scrolled).toBeGreaterThan(0);
      const selectedName = (setup.frame().match(/many-\d\d(?=[^\n]*Feb|[^\n]*Due|[^\n]*KB)/g) ?? []).at(-1) ?? "";
      expect(selectedName).not.toBe("");
      const before = management.getProviderCacheSummary(data.root).groups;
      await setup.key("r");
      expect(setup.frame()).toContain(`Reset ${selectedName}?`);
      expect(setup.frame()).toContain("enter confirm");
      await setup.key("ESCAPE");
      expect(management.getProviderCacheSummary(data.root).groups).toEqual(before);
      await setup.keys("r", "RETURN");
      expect(list.scrollTop).toBe(scrolled);
      setup.expectSelected(selectedName);
      await setup.keys("a", "RETURN");
      expect(list.scrollTop).toBe(scrolled);
      setup.expectSelected(selectedName);
    });
  } finally {
    await data.dispose();
  }
});
