import { expect, test } from "bun:test";
import { createRoot, createSignal } from "solid-js";
import { cellWidth } from "../../utils/terminal-text";
import { useLogSearch, useSidewaysReveal } from "./log-search";

test("a kept search picks up the first hit as soon as matching text arrives", async () => {
  await createRoot(async dispose => {
    try {
      const [texts, setTexts] = createSignal<string[]>(["nothing here"]);
      const search = useLogSearch({ texts, scrollToLine: () => false });
      search.setQuery("needle");
      await Promise.resolve();
      expect(search.position()).toBe("0/0");
      setTexts(["nothing here", "a needle line"]);
      await Promise.resolve();
      expect(search.current()).toBe(1);
      expect(search.position()).toBe("1/1");
    } finally {
      dispose();
    }
  });
});

test("with wrap off, a hit after wide characters moves into view by columns, not by characters", () => {
  const line = `${"名".repeat(40)} needle`;
  createRoot(dispose => {
    const cut = useSidewaysReveal({
      search: { current: () => 0, term: () => "needle" },
      texts: () => [line],
      wrap: () => false,
      width: () => 40,
    });
    const shown = cut(line);
    const hitEnd = shown.indexOf("needle") + "needle".length;
    expect(shown.startsWith("…")).toBe(true);
    expect(shown).toContain("needle");
    expect(cellWidth(shown.slice(0, hitEnd))).toBeLessThanOrEqual(40);
    dispose();
  });
});
