/**
 * Test preload: every key press a test makes counts. The app drops a j/k press closer than a frame to the last (a held
 * key, `src/tui/keyboard/repeat.ts`); a test presses as fast as the machine runs, so a press counted on a slow runner
 * and was dropped on a fast one. A test of that thinning turns it on and off again itself.
 */
import { thinRepeatNav } from "../src/tui/keyboard/repeat";

thinRepeatNav(false);
