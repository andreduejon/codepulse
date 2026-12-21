import { expect, mock, test } from "bun:test";
import { createSignal } from "solid-js";
import { testRender } from "../../testing/render";
import { waitForFrame } from "../../testing/wait";
import { createThemeState, ThemeContext } from "../context/theme";
import { DropdownField } from "./dropdown-field";

const jobs = ["https://ci.example.com/job/shop-nightly", "https://ci.example.com/job/platform/job/gateway"].map(
  value => ({ value }),
);

test("a caller's draft that follows the typing (the Menu's) still narrows the list, and Enter takes the match", async () => {
  const [draft, setDraft] = createSignal("");
  const submitted = mock((_value: string) => {});
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <box flexDirection="column" paddingTop={1}>
          <DropdownField
            initial={draft()}
            placeholder="Enter job address…"
            width={60}
            suggestions={jobs}
            onInput={setDraft}
            onSubmit={submitted}
            onCancel={() => {}}
          />
        </box>
      </ThemeContext.Provider>
    ),
    { width: 80, height: 20 },
  );
  try {
    await setup.renderOnce();
    await setup.mockInput.typeText("gate");
    setup.mockInput.pressArrow("down");
    const frame = await waitForFrame(setup, "job/gateway");
    expect(frame).not.toContain("shop-nightly");
    // The match is chosen as it was typed: Enter puts it in the field, Enter again takes it.
    setup.mockInput.pressEnter();
    await waitForFrame(setup, frame => !frame.includes("┌"));
    setup.mockInput.pressEnter();
    expect(submitted).toHaveBeenCalledWith("https://ci.example.com/job/platform/job/gateway");
  } finally {
    await setup.dispose();
  }
});
