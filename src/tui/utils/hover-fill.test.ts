import { expect, test } from "bun:test";
import { hoverFill, mixHex } from "./hover-fill";

const theme = { foreground: "#eef0f2", background: "#1c1c1e" };

test("mixHex goes the given share of the way to the other colour", () => {
  expect(mixHex("#000000", "#ffffff", 0.2)).toBe("#333333");
  expect(mixHex("#a380df", "#a380df", 0.5)).toBe("#a380df");
});

test("a badge under the mouse is 20% lighter: toward the text colour", () => {
  expect(hoverFill("#a380df", theme)).toBe(mixHex("#a380df", theme.foreground, 0.2));
  expect(hoverFill("#e5b567", theme)).toBe(mixHex("#e5b567", theme.foreground, 0.2));
});

test("a badge near the text colour, where lighter wouldn't show, goes 20% toward the background", () => {
  expect(hoverFill("#e8e4e1", theme)).toBe(mixHex("#e8e4e1", theme.background, 0.2));
});

test("in a light theme the text colour is dark, so the badge goes darker; a colour it can't read stays", () => {
  expect(hoverFill("#a380df", { foreground: "#202020", background: "#fafafa" })).toBe(
    mixHex("#a380df", "#202020", 0.2),
  );
  expect(hoverFill("red", theme)).toBe("red");
});
