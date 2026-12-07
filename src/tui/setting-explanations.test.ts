import { expect, test } from "bun:test";
import { LOGO_WIDTH } from "./components/logo-banner";
import { SETTING_EXPLANATIONS } from "./setting-explanations";
import { wrapWords } from "./utils/wrap-words";

/** The guided setup's banner text: the logo's width less the banner's frame, padding and indent. */
const BANNER_TEXT_WIDTH = LOGO_WIDTH - 1 - 2 - 8;

test("every explanation fits the guided setup's banner in two lines, and has no semicolon", () => {
  for (const [setting, text] of Object.entries(SETTING_EXPLANATIONS)) {
    expect(wrapWords(text, BANNER_TEXT_WIDTH).length, setting).toBeLessThanOrEqual(2);
    expect(text, setting).not.toContain(";");
  }
});
