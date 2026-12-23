import { expect, test } from "bun:test";
import { createSignal, Show } from "solid-js";
import { testRender } from "../../testing/render";
import { useKeys, useKeyWatch } from "./dispatcher";

function Keys(props: {
  name: string;
  seen: string[];
  modal?: boolean;
  modifiedKeys?: string[];
  onKey?: (name: string, stop: () => void) => void;
}) {
  useKeys(
    event => {
      const held = `${event.ctrl ? "ctrl+" : ""}${event.meta || event.option ? "alt+" : ""}`;
      props.seen.push(`${props.name}:${held}${event.name}`);
      props.onKey?.(event.name, () => event.stopPropagation());
    },
    { modal: props.modal, modifiedKeys: props.modifiedKeys },
  );
  return null;
}

test("the newest handler sees a key first; a modal one keeps it from those below until it closes", async () => {
  const seen: string[] = [];
  const [open, setOpen] = createSignal(true);
  const setup = await testRender(
    () => (
      <>
        <Keys name="app" seen={seen} />
        <Show when={open()}>
          <Keys name="dialog" seen={seen} modal onKey={name => name === "q" && setOpen(false)} />
        </Show>
      </>
    ),
    { width: 40, height: 10 },
  );
  try {
    await setup.flush();
    setup.mockInput.pressKey("j");
    // The dialog closes on this key: it is still the dialog's, not the app's too.
    setup.mockInput.pressKey("q");
    await setup.flush();
    setup.mockInput.pressKey("k");
    expect(seen).toEqual(["dialog:j", "dialog:q", "app:k"]);
  } finally {
    await setup.dispose();
  }
});

test("a handler removed while a key is handled doesn't see that key", async () => {
  const seen: string[] = [];
  const [panel, setPanel] = createSignal(true);
  const setup = await testRender(
    () => (
      <>
        <Show when={panel()}>
          <Keys name="panel" seen={seen} />
        </Show>
        {/* Mounted later, so it sees keys first: x closes the panel below it. */}
        <Keys name="overlay" seen={seen} onKey={name => name === "x" && setPanel(false)} />
      </>
    ),
    { width: 40, height: 10 },
  );
  try {
    await setup.flush();
    setup.mockInput.pressKey("a");
    setup.mockInput.pressKey("x");
    expect(seen).toEqual(["overlay:a", "panel:a", "overlay:x"]);
  } finally {
    await setup.dispose();
  }
});

test("a handler that stops a key keeps it from the handlers below", async () => {
  const seen: string[] = [];
  const setup = await testRender(
    () => (
      <>
        <Keys name="first" seen={seen} />
        <Keys name="second" seen={seen} onKey={(name, stop) => name === "x" && stop()} />
        <Keys name="third" seen={seen} />
      </>
    ),
    { width: 40, height: 10 },
  );
  try {
    await setup.flush();
    setup.mockInput.pressKey("a");
    setup.mockInput.pressKey("x");
    expect(seen).toEqual(["third:a", "second:a", "first:a", "third:x", "second:x"]);
  } finally {
    await setup.dispose();
  }
});

function Watch(props: { seen: string[] }) {
  useKeyWatch(event => props.seen.push(`watch:${event.name}`));
  return null;
}

test("a watch sees every key before any handler, also one a modal handler or a stop keeps from the others", async () => {
  const seen: string[] = [];
  const setup = await testRender(
    () => (
      <>
        <Watch seen={seen} />
        <Keys name="app" seen={seen} />
        <Keys name="dialog" seen={seen} modal onKey={(name, stop) => name === "x" && stop()} />
      </>
    ),
    { width: 40, height: 10 },
  );
  try {
    await setup.flush();
    setup.mockInput.pressKey("j");
    setup.mockInput.pressKey("x");
    expect(seen).toEqual(["watch:j", "dialog:j", "watch:x", "dialog:x"]);
  } finally {
    await setup.dispose();
  }
});

test("a letter held with Ctrl or Alt reaches only a handler that names it, and a modal handler still keeps it", async () => {
  const seen: string[] = [];
  const [open, setOpen] = createSignal(false);
  const setup = await testRender(
    () => (
      <>
        <Keys name="app" seen={seen} modifiedKeys={["ctrl+f"]} />
        <Keys name="panel" seen={seen} />
        <Show when={open()}>
          <Keys name="dialog" seen={seen} modal />
        </Show>
      </>
    ),
    { width: 40, height: 10 },
  );
  try {
    await setup.flush();
    setup.mockInput.pressKey("f", { ctrl: true });
    setup.mockInput.pressKey("f", { meta: true });
    setup.mockInput.pressKey("p", { ctrl: true });
    // Not a letter: an arrow with Ctrl is still the arrow's, for every handler.
    setup.mockInput.pressArrow("down", { ctrl: true });
    setup.mockInput.pressKey("f");
    expect(seen).toEqual(["app:ctrl+f", "panel:ctrl+down", "app:ctrl+down", "panel:f", "app:f"]);
    seen.length = 0;
    setOpen(true);
    await setup.flush();
    setup.mockInput.pressKey("f", { ctrl: true });
    expect(seen).toEqual([]);
  } finally {
    await setup.dispose();
  }
});
