import { expect, test } from "bun:test";
import { contrast, deltaE2000, deltaE2000Lab } from "./color-metrics";

test("the measures match their references: WCAG's ratios, and Sharma, Wu and Dalal's CIEDE2000 test pairs", () => {
  expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
  expect(contrast("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
  // Their table's pairs 1, 7, 17 and 25 (CIELAB), with the differences it gives.
  expect(deltaE2000Lab([50, 2.6772, -79.7751], [50, 0, -82.7485])).toBeCloseTo(2.0425, 4);
  expect(deltaE2000Lab([50, 0, 0], [50, -1, 2])).toBeCloseTo(2.3669, 4);
  expect(deltaE2000Lab([50, 2.5, 0], [73, 25, -18])).toBeCloseTo(27.1492, 4);
  expect(deltaE2000Lab([60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387])).toBeCloseTo(1.2644, 4);
  expect(deltaE2000("#ff0000", "#ff0000")).toBe(0);
});
