import { expect, mock, test } from "bun:test";
import type { SonarSettings } from "../../../core/sonar/definition";
import { DEFAULT_SONAR_CONFIG } from "../../../core/sonar/types";
import type { SettingItem } from "../../hooks/menu-items-types";
import { buildSonarProviderItems } from "./menu-items";

const settings: SonarSettings = {
  ...DEFAULT_SONAR_CONFIG,
  enabled: true,
  url: "https://sonar.example.com",
  projects: [{ key: "42_shop:web" }],
};

const labelled = (items: SettingItem[], label: string) => items.find(item => "label" in item && item.label === label);

test("New project takes a project's exact key: a key already listed, or one with a space, is no draft to save", () => {
  const save = mock((_next: SonarSettings) => {});
  const search = labelled(buildSonarProviderItems(settings, save), "New project");
  if (search?.kind !== "editable") throw new Error("no New project row");
  expect(search.placeholder).toBe("Enter project key…");
  expect(search.isDraftValid?.("42_shop:api")).toBe(true);
  expect(search.isDraftValid?.("42_shop:web")).toBe(false);
  expect(search.isDraftValid?.("shop web")).toBe(false);
  expect(search.isDraftValid?.("  ")).toBe(false);
  search.set(" 42_shop:api ");
  expect(save.mock.calls[0]?.[0].projects).toEqual([{ key: "42_shop:web" }, { key: "42_shop:api" }]);
  search.set("42_shop:web");
  expect(save).toHaveBeenCalledTimes(1);
});

test("each project is a row of its own, copied with Enter and forgotten with its key", () => {
  const save = mock((_next: SonarSettings) => {});
  const row = labelled(buildSonarProviderItems(settings, save), "Project #1");
  if (row?.kind !== "copyable") throw new Error("no project row");
  expect(row.get()).toBe("42_shop:web");
  row.onForget?.();
  expect(save.mock.calls[0]?.[0].projects).toEqual([]);
});

test("turned off, only Enabled and Last refresh show", () => {
  const items = buildSonarProviderItems({ ...settings, enabled: false }, () => {});
  expect(items.map(item => ("label" in item ? item.label : item.kind))).toEqual(["Sonar", "Enabled", "Last refresh"]);
});
