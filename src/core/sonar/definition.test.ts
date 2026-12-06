/** Sonar's stored Dashboard events: what the cache holds, as the view shows it. */
import { expect, test } from "bun:test";
import { sonarProvider } from "./definition";
import { SONAR_CACHE_VERSION } from "./merge";
import type { SonarAdapters } from "./service";
import type { SonarAnalysis } from "./types";

const analysis = (key: string, project: string, server: string): SonarAnalysis => ({
  key,
  project,
  projectName: project,
  branch: "main",
  sonarBranch: "main",
  sha: "a".repeat(40),
  date: "2026-12-02T10:00:00+0000",
  gate: "passed",
  conditions: [],
  measures: { ratings: {}, coverage: null, duplication: null, issues: {} },
  url: `${server}/dashboard?id=${encodeURIComponent(project)}&branch=main`,
});

test("stored events are only the configured projects' on the configured server: a project forgotten goes", async () => {
  const held = [
    analysis("kept", "42_shop:web", "https://sonar.example.com"),
    analysis("forgotten", "42_shop:old", "https://sonar.example.com"),
    analysis("other-server", "42_shop:web", "https://other.example.com"),
  ];
  const adapters = {
    cache: () => ({ peekAll: async () => [{ version: SONAR_CACHE_VERSION, sha: "a".repeat(40), analyses: held }] }),
  } as unknown as SonarAdapters;
  const stored = sonarProvider.storedEvents;
  if (!stored) throw new Error("no stored events");
  const keys = async (settings?: Parameters<typeof stored>[2]) =>
    (await stored(adapters, "/repo", settings)).map(event => event.entry);
  expect(await keys({ url: "https://sonar.example.com", projects: [{ key: "42_shop:web" }] })).toEqual(["kept"]);
  // Without the app's settings (a caller that has none), all of them.
  expect((await keys()).sort()).toEqual(["forgotten", "kept", "other-server"]);
});
