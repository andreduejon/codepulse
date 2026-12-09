import { expect, test } from "bun:test";
import { contrast, deltaE2000, deltaE2000Lab, fromOklch, simulate, toOklch } from "./color-metrics";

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

test("colour blindness keeps greys, and takes red and green near each other for the red- and green-weak", () => {
  for (const kind of ["protanopia", "deuteranopia", "tritanopia"] as const) {
    expect(simulate("#808080", kind)).toBe("#808080");
    expect(simulate("#ffffff", kind)).toBe("#ffffff");
  }
  const apart = (kind: "protanopia" | "deuteranopia" | "tritanopia") =>
    deltaE2000(simulate("#d03030", kind), simulate("#30a030", kind));
  expect(deltaE2000("#d03030", "#30a030")).toBeGreaterThan(50);
  expect(apart("deuteranopia")).toBeLessThan(20);
  expect(apart("protanopia")).toBeLessThan(30);
  expect(apart("tritanopia")).toBeGreaterThan(40);
});

test("OKLCH goes and comes back, and says when a screen can't show a colour", () => {
  for (const color of ["#000000", "#ffffff", "#e06c75", "#98c379", "#61afef"])
    expect(fromOklch(toOklch(color))).toBe(color);
  expect(toOklch("#ffffff")[0]).toBeCloseTo(1, 3);
  expect(fromOklch([0.9, 0.4, 140])).toBeNull();
});
