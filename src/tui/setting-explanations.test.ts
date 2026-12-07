import { expect, test } from "bun:test";
import { builtInProviders } from "../providers";
import { LOGO_WIDTH } from "./components/logo-banner";
import { providerExplanation, SETTING_EXPLANATIONS } from "./setting-explanations";
import { wrapWords } from "./utils/wrap-words";

/** The guided setup's banner text: the logo's width less the banner's frame, padding and indent. */
const BANNER_TEXT_WIDTH = LOGO_WIDTH - 1 - 2 - 8;

/** Every text the banner shows of a setting: the repository's, each provider's switch and its step's rows. */
const explanations = (): [string, string][] => [
  ...Object.entries(SETTING_EXPLANATIONS),
  ...builtInProviders.flatMap(({ module }) => [
    [module.definition.displayName, providerExplanation(module.definition.displayName)] as [string, string],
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

test("each provider's step names rows its Menu has, and explains each", () => {
  for (const { module } of builtInProviders) {
    const setup = module.setup;
    if (!setup) continue;
    for (const label of setup.sections.flatMap(section => section.rows))
      expect(setup.explanations[label], `${module.definition.displayName} ${label}`).toBeString();
  }
});
