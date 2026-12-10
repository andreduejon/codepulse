import { describe, expect, test } from "bun:test";
import { DEFAULT_DASHBOARD_SETTINGS } from "../../../core/dashboard-settings";
import { type JenkinsSettings, jenkinsProvider } from "../../../core/jenkins/definition";
import { JENKINS_ID } from "../../../core/jenkins/id";
import type { SettingsSection } from "../../../core/settings/provider-section";
import { buildJenkinsProviderItems, JENKINS_SETUP } from "../../providers/jenkins/menu-items";
import type { ProviderSetup } from "../../providers/module";
import type { RepositoryPreferences } from "../../settings/repository-preferences";
import { type SetupSnapshot, setupChanges, setupNeeds } from "./changes";
import type { CopySource, SetupProvider } from "./model";
import { copiedSettings, copyChoices, neededPhrase, providerNeeds, providerValues } from "./provider-rows";

const PREFERENCES: RepositoryPreferences = {
  theme: "original",
  startView: "git",
  pageSize: 200,
  showAllBranches: true,
  autoRefreshSeconds: 30,
  autoFetchSeconds: 0,
  autoFastForward: false,
  tooltips: true,
  tooltipDelayMs: 500,
};
const JOB = "https://jenkins.example.com/job/shop-web";
const OTHER_JOB = "https://jenkins.example.com/job/shop-api";

const jenkinsSettings = (settings: Partial<JenkinsSettings> = {}): JenkinsSettings => ({
  ...jenkinsProvider.settings.defaults,
  enabled: false,
  ...settings,
});

/** Jenkins as the setup sees it: the token's variable is set only when it is JENKINS_TOKEN. */
const jenkins: SetupProvider = {
  id: JENKINS_ID,
  name: "Jenkins",
  settings: jenkinsSettings(),
  rows: (draft, update) =>
    buildJenkinsProviderItems(draft as JenkinsSettings, undefined, update, () => "never", {
      isSet: token => token.tokenEnvVar === "JENKINS_TOKEN",
      failure: () => null,
      ran: () => false,
    }),
  setup: JENKINS_SETUP as unknown as ProviderSetup<SettingsSection>,
  suggestions: () => [],
};

const snapshot = (over: Partial<SetupSnapshot> = {}): SetupSnapshot => ({
  group: "",
  appName: "",
  preferences: PREFERENCES,
  choices: { themes: [], startViews: [] },
  dashboard: DEFAULT_DASHBOARD_SETTINGS,
  providers: { [JENKINS_ID]: jenkinsSettings() },
  ...over,
});

const source = (name: string, group: string | undefined, providers: CopySource["providers"] = {}): CopySource => ({
  name,
  group,
  preferences: PREFERENCES,
  dashboard: DEFAULT_DASHBOARD_SETTINGS,
  providers,
});

describe("what Save changes", () => {
  test("nothing changed is no change", () => {
    expect(setupChanges([jenkins], snapshot(), snapshot())).toEqual([]);
  });

  test("each change in the steps' order, a value never set reading none", () => {
    const after = snapshot({
      group: "shop",
      dashboard: { ...DEFAULT_DASHBOARD_SETTINGS, enabled: !DEFAULT_DASHBOARD_SETTINGS.enabled },
      providers: { [JENKINS_ID]: jenkinsSettings({ enabled: true, username: "ci-bot" }) },
    });
    const changes = setupChanges([jenkins], snapshot(), after);
    expect(changes.map(c => [c.section, c.label, c.before, c.after])).toEqual([
      ["Repository", "Group", "none", "shop"],
      [
        "Dashboard",
        "Enabled",
        DEFAULT_DASHBOARD_SETTINGS.enabled ? "on" : "off",
        DEFAULT_DASHBOARD_SETTINGS.enabled ? "off" : "on",
      ],
      ["Jenkins", "Enabled", "off", "on"],
      ["Jenkins", "Username", "none", "ci-bot"],
    ]);
  });

  test("a list's entries added and removed, each its own change", () => {
    const before = snapshot({ providers: { [JENKINS_ID]: jenkinsSettings({ enabled: true, jobs: [{ url: JOB }] }) } });
    const after = snapshot({
      providers: { [JENKINS_ID]: jenkinsSettings({ enabled: true, jobs: [{ url: OTHER_JOB }] }) },
    });
    const changes = setupChanges([jenkins], before, after);
    expect(changes.map(c => [c.label, c.after, c.entry])).toEqual([
      ["Job removed", JOB, true],
      ["Job added", OTHER_JOB, true],
    ]);
  });

  test("a provider off before and after says it stays off", () => {
    const after = snapshot({ providers: { [JENKINS_ID]: jenkinsSettings({ username: "ci-bot" }) } });
    const [change] = setupChanges([jenkins], snapshot(), after);
    expect(change).toMatchObject({ section: "Jenkins", label: "Username", note: "stays off" });
  });
});

describe("what a provider still needs", () => {
  test("a provider off needs nothing", () => {
    expect(
      setupNeeds(
        [jenkins],
        () => jenkinsSettings(),
        () => ["Java"],
      ),
    ).toEqual([]);
  });

  test("its settings first, then the tools it lacks", () => {
    const on = jenkinsSettings({ enabled: true, tokenEnvVar: "JENKINS_TOKEN" });
    expect(providerNeeds(jenkins, on)).toEqual(["Username", "a job"]);
    const [need] = setupNeeds(
      [jenkins],
      () => on,
      () => ["Java"],
    );
    expect(need).toEqual({ name: "Jenkins", missing: ["Username", "a job"], tools: ["Java"] });
    expect(neededPhrase(need.missing, need.tools)).toBe("A username, a job and Java");
  });

  test("a provider with what it needs is not listed", () => {
    const ready = jenkinsSettings({
      enabled: true,
      tokenEnvVar: "JENKINS_TOKEN",
      username: "ci-bot",
      jobs: [{ url: JOB }],
    });
    expect(
      setupNeeds(
        [jenkins],
        () => ready,
        () => [],
      ),
    ).toEqual([]);
  });
});

describe("a provider's values and copying them", () => {
  test("its values by label, its lists by what an entry is", () => {
    const { values, lists } = providerValues(jenkins, jenkinsSettings({ username: "ci-bot", jobs: [{ url: JOB }] }));
    expect(values.get("Username")).toBe("ci-bot");
    expect(lists.get("Job")).toEqual([JOB]);
  });

  test("another repository's settings copied, its lists staying this one's", () => {
    const from = jenkinsSettings({ enabled: true, username: "ci-bot", jobs: [{ url: OTHER_JOB }] });
    const into = jenkinsSettings({ jobs: [{ url: JOB }] });
    const copied = copiedSettings(jenkins, from, into) as JenkinsSettings;
    expect(copied.username).toBe("ci-bot");
    expect(copied.enabled).toBe(true);
    expect(copied.jobs).toEqual([{ url: JOB }]);
  });

  test("Copy from lists this group first, those without one last, with headers only for more than one group", () => {
    const one = copyChoices([source("b", "shop"), source("a", "shop")], "shop", [jenkins]);
    expect(one.map(s => [s.value, s.group])).toEqual([
      ["b", undefined],
      ["a", undefined],
    ]);
    const many = copyChoices(
      [
        source("loose", undefined),
        source("pay", "payments"),
        source("web", "shop", { [JENKINS_ID]: { enabled: true } }),
      ],
      "shop",
      [jenkins],
    );
    expect(many.map(s => s.value)).toEqual(["web", "pay", "loose"]);
    expect(many[0].about).toBe("In group shop. Jenkins is on.");
    expect(many[2].about).toBe("In no group. No provider is on.");
  });
});
