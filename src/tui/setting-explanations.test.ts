import { expect, test } from "bun:test";
import { createRoot } from "solid-js";
import type { SettingsSection } from "../core/settings/provider-section";
import { snykRequirements } from "../core/snyk/requirements";
import { tokenCommandRequirements } from "../core/token";
import { builtInProviders } from "../providers";
import { LOGO_WIDTH } from "./components/logo-banner";
import { createAppState } from "./context/state";
import { providerExplanation, SETTING_EXPLANATIONS } from "./setting-explanations";
import { wrapWords } from "./utils/wrap-words";

/** The guided setup's banner text: the logo's width less the banner's frame, padding and indent. */
const BANNER_TEXT_WIDTH = LOGO_WIDTH - 1 - 2 - 8;

/** Every text the banner shows of a setting: the repository's, each provider's switch and its step's rows. */
const explanations = (): [string, string][] => [
  ...Object.entries(SETTING_EXPLANATIONS),
  ...builtInProviders.flatMap(({ module }) => [
    [
      module.definition.displayName,
      providerExplanation(module.definition.displayName, module.setup?.shows ?? "results"),
    ] as [string, string],
    ...Object.entries(module.setup?.explanations ?? {}).map(([label, text]): [string, string] => [
      `${module.definition.displayName} ${label}`,
      text,
    ]),
  ]),
];

test("every explanation fits the guided setup's banner in two lines, and has no semicolon", () => {
  for (const [setting, text] of explanations()) {
    expect(wrapWords(text, BANNER_TEXT_WIDTH).length, setting).toBeLessThanOrEqual(2);
    expect(text, setting).not.toContain(";");
  }
});

test("every requirement's texts fit the banner in two lines, with every kind of project at once", () => {
  const never = () => new Promise<never>(() => {});
  const files = [
    "pom.xml",
    "build.gradle",
    "build.gradle.kts",
    "package.json",
    "bun.lock",
    "go.mod",
    "web/package.json",
  ];
  const requirements = [
    ...snykRequirements([...files, "web/package-lock.json", "web/pnpm-lock.yaml"], never),
    ...tokenCommandRequirements(
      ["GitHub", "Jenkins", "OpenShift"].map(provider => ({ provider, command: "demo-vault read token" })),
      never,
    ),
  ];
  expect(requirements.length).toBeGreaterThan(5);
  for (const { label, neededFor, missing } of requirements)
    for (const text of [neededFor, missing]) {
      expect(wrapWords(text, BANNER_TEXT_WIDTH).length, `${label}: ${text}`).toBeLessThanOrEqual(2);
      expect(text, label).not.toContain(";");
    }
});

test("each provider's step names rows its Menu has, and explains each", () => {
  for (const { module } of builtInProviders) {
    const setup = module.setup;
    if (!setup) continue;
    for (const label of setup.sections.flatMap(section => section.rows))
      expect(setup.explanations[label], `${module.definition.displayName} ${label}`).toBeString();
  }
});

test("each label a provider's step names is a row its Menu has, signing in by a variable and by a command", () => {
  createRoot(dispose => {
    const { state, actions } = createAppState();
    // A GitHub Enterprise remote: GitHub's Host and Allow host show.
    actions.setRemoteUrl("git@github.example.com:shop/web.git");
    for (const { module } of builtInProviders) {
      const setup = module.setup;
      if (!setup) continue;
      const labels = new Set<string>();
      for (const tokenFrom of ["variable", "command"]) {
        const items = module.menuItems({
          settings: { ...module.definition.settings.defaults, enabled: true, tokenFrom } as SettingsSection,
          update: () => {},
          lastRefresh: () => "never",
          tokens: { isSet: () => true, failure: () => null, ran: () => false },
          state,
        });
        for (const item of items) if ("label" in item) labels.add(item.label);
      }
      for (const label of setup.sections.flatMap(section => section.rows)) {
        // A list's entries ("Job #") show only once it has one: its adder (New job) stands for it.
        if (label.endsWith("#")) continue;
        expect([...labels], `${module.definition.displayName} ${label}`).toContain(label);
      }
    }
    dispose();
  });
});
