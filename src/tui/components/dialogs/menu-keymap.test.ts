import { expect, test } from "bun:test";
import { routeMenuKey } from "./menu-keymap";

test("only a bare f forgets the selected row: ctrl+f pulls, alt+f is no Menu key", () => {
  const f = (modifiers: { ctrl?: boolean; meta?: boolean; option?: boolean }) =>
    routeMenuKey({ mode: "normal", keyName: "f", selectedKind: "other", ...modifiers }).action;
  expect(f({})).toBe("forget");
  expect(f({ ctrl: true })).toBe("pull");
  expect(f({ meta: true })).toBe("none");
  expect(f({ option: true })).toBe("none");
});
