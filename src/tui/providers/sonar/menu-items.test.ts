import { afterEach, expect, mock, test } from "bun:test";
import { createRoot } from "solid-js";
import { SONAR_BANNER } from "../../../core/sonar/banner";
import type { SonarSettings } from "../../../core/sonar/definition";
import type { SonarAdapters } from "../../../core/sonar/service";
import { DEFAULT_SONAR_CONFIG } from "../../../core/sonar/types";
import { eventually } from "../../../testing/wait";
import type { SettingItem } from "../../hooks/menu-items-types";
import { buildSonarProviderItems, clearSonarProjectSearch } from "./menu-items";

afterEach(clearSonarProjectSearch);

const settings: SonarSettings = {
  ...DEFAULT_SONAR_CONFIG,
  enabled: true,
  url: "https://sonar.example.com",
  projects: [{ key: "42_shop:web", name: "shop:web" }],
};

function adapters(token: string | null = "squ_token") {
  const searchProjects = mock(async (_server: string, _token: string, _query: string) => [
    { key: "42_shop:web", name: "shop:web" },
    { key: "42_shop:api", name: "shop:api" },
  ]);
  return {
    searchProjects,
    adapters: { api: { searchProjects }, token: () => token } as unknown as SonarAdapters,
  };
}

const rows = (build: () => SettingItem[]) =>
  createRoot(dispose => {
    const items = build();
    dispose();
    return items;
  });
const labelled = (items: SettingItem[], label: string) => items.find(item => "label" in item && item.label === label);

test("New project searches the server: each match is a row, one already added says so, Enter adds another", async () => {
  const save = mock((_next: SonarSettings) => {});
  const { adapters: sonar, searchProjects } = adapters();
  const build = () => rows(() => buildSonarProviderItems(settings, save, sonar));
  const search = labelled(build(), "New project");
  if (search?.kind !== "editable") throw new Error("no New project row");
  search.set("  shop ");
  expect(searchProjects).toHaveBeenCalledWith("https://sonar.example.com", "squ_token", "shop");
  await eventually(() => expect(labelled(build(), "+ shop:api")).toBeDefined());
  const items = build();
  const added = labelled(items, "+ shop:web");
  const api = labelled(items, "+ shop:api");
  if (added?.kind !== "action" || api?.kind !== "action") throw new Error("no matches");
  expect(added.disabled?.()).toBe(true);
  expect(added.get?.()).toBe("added");
  expect(api.get?.()).toBe("42_shop:api");
  api.run();
  expect(save.mock.calls[0]?.[0].projects).toEqual([
    { key: "42_shop:web", name: "shop:web" },
    { key: "42_shop:api", name: "shop:api" },
  ]);
  // Added: the matches go.
  expect(labelled(build(), "+ shop:api")).toBeUndefined();
  // The project list: each one copyable and forgettable.
  expect(labelled(build(), "Project #1")).toMatchObject({ kind: "copyable" });
});

test("without a server or token, the search says which is missing and asks nothing", () => {
  const { adapters: sonar, searchProjects } = adapters(null);
  const build = () => rows(() => buildSonarProviderItems(settings, () => {}, sonar));
  const search = labelled(build(), "New project");
  if (search?.kind !== "editable") throw new Error("no New project row");
  search.set("shop");
  expect(searchProjects).not.toHaveBeenCalled();
  expect(labelled(build(), SONAR_BANNER.missingToken("SONAR_TOKEN"))).toBeDefined();
});

test("turned off, only Enabled and Last refresh show", () => {
  const items = rows(() => buildSonarProviderItems({ ...settings, enabled: false }, () => {}, adapters().adapters));
  expect(items.map(item => ("label" in item ? item.label : item.kind))).toEqual(["Sonar", "Enabled", "Last refresh"]);
});
