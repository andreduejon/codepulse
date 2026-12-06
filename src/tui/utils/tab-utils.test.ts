import { expect, test } from "bun:test";
import { INFO_TAB, STASHES_TAB } from "../../core/app-state";
import { GITHUB_PULLS_TAB } from "../../core/github/id";
import { OPENSHIFT_EVENTS_TAB } from "../../core/openshift/id";
import { defaultPorts } from "../context/ports";
import { opensHint } from "./tab-utils";
import { plainNote, uiName } from "./ui-name";

test("what a click opens, by its tab's name as the tab bar shows it (marked as UI): a tab, or an entry in it", () => {
  const providers = defaultPorts().providers;
  expect(opensHint(providers, { tab: INFO_TAB })).toBe(`click to open the ${uiName("Info")} tab`);
  expect(opensHint(providers, { tab: STASHES_TAB })).toBe(`click to open the ${uiName("Stashes")} tab`);
  expect(opensHint(providers, { tab: GITHUB_PULLS_TAB, entry: "12" })).toBe(
    `click to open it in the ${uiName("Pull requests")} tab`,
  );
  expect(plainNote(opensHint(providers, { tab: OPENSHIFT_EVENTS_TAB }))).toBe("click to open the Events tab");
});
