/**
 * Every key handler of the app goes through one listener per renderer, newest first: what opened last (a dialog over
 * the graph, a search row in a log) sees a key before what is below it. A modal handler (a dialog, a screen) keeps every
 * key from the handlers below it; any handler can keep one key from them with `stopPropagation()`. A handler removed
 * while a key is being handled (a dialog closed by the key) doesn't see that key, so no handler runs against props
 * that are gone ("Stale read from <Show>"). A watch sees every key before them, and keeps none from them.
 */
import type { KeyEvent } from "@opentui/core";
import { useRenderer } from "@opentui/solid";
import { onCleanup, onMount } from "solid-js";
import { debugError } from "../../core/banner";

export type KeyHandler = (event: KeyEvent) => void;

interface Registration {
  handler: KeyHandler;
  modal: boolean;
  modifiedKeys: readonly string[];
}

/**
 * A letter, digit or sign held with Ctrl, Alt or Option is another key (`ctrl+f`, `alt+f`), never the bare one: it
 * reaches only a handler that names it. Null for any other key, an arrow, Enter or Esc with a modifier included.
 */
function modifiedKey(event: KeyEvent): string | null {
  if (event.name.length !== 1 || !(event.ctrl || event.meta || event.option)) return null;
  return `${event.ctrl ? "ctrl+" : ""}${event.meta || event.option ? "alt+" : ""}${event.name}`;
}

interface KeyDispatcher {
  /** Mounted handlers, oldest first. */
  registrations: Registration[];
  /** What watches every key (the tooltip, which a key closes), before any handler. */
  watches: KeyHandler[];
}

/** One dispatcher per renderer (the app's, or each test's): no state outlives its renderer. */
const dispatchers = new WeakMap<object, KeyDispatcher>();

function dispatcherFor(renderer: ReturnType<typeof useRenderer>): KeyDispatcher {
  const existing = dispatchers.get(renderer);
  if (existing) return existing;
  const dispatcher: KeyDispatcher = { registrations: [], watches: [] };
  renderer.keyInput.on("keypress", (event: KeyEvent) => {
    const modified = modifiedKey(event);
    for (const watch of [...dispatcher.watches]) {
      try {
        watch(event);
      } catch (error) {
        debugError("error", error);
      }
    }
    for (const registration of [...dispatcher.registrations].reverse()) {
      if (!dispatcher.registrations.includes(registration)) continue;
      if (modified === null || registration.modifiedKeys.includes(modified)) {
        try {
          registration.handler(event);
        } catch (error) {
          debugError("error", error);
        }
      }
      if (registration.modal || event.propagationStopped) return;
    }
  });
  dispatchers.set(renderer, dispatcher);
  return dispatcher;
}

/**
 * Handles keys while the calling component is mounted, in place of OpenTUI's `useKeyboard`. `modal`: the handlers
 * mounted before it (the app's, beneath a dialog) see no key while it is. `modifiedKeys`: the letters held with Ctrl,
 * Alt or Option it handles (`ctrl+f`), as `modifiedKey` names them. It sees no other.
 */
export function useKeys(
  handler: KeyHandler,
  options: { modal?: boolean; modifiedKeys?: readonly string[] } = {},
): void {
  const renderer = useRenderer();
  const registration: Registration = {
    handler,
    modal: options.modal ?? false,
    modifiedKeys: options.modifiedKeys ?? [],
  };
  onMount(() => dispatcherFor(renderer).registrations.push(registration));
  onCleanup(() => {
    const registrations = dispatcherFor(renderer).registrations;
    const index = registrations.indexOf(registration);
    if (index >= 0) registrations.splice(index, 1);
  });
}

/** Keys for a dialog or a screen: nothing beneath it (the app's keys) sees a key while it is open. */
export function useModalKeys(handler: KeyHandler, options: { modifiedKeys?: readonly string[] } = {}): void {
  useKeys(handler, { ...options, modal: true });
}

/**
 * Sees every key while the calling component is mounted, before any handler, and keeps none from them: for what a key
 * should only end (the tooltip, whose target the keyboard moves). Not for handling a key.
 */
export function useKeyWatch(watch: KeyHandler): void {
  const renderer = useRenderer();
  onMount(() => dispatcherFor(renderer).watches.push(watch));
  onCleanup(() => {
    const watches = dispatcherFor(renderer).watches;
    const index = watches.indexOf(watch);
    if (index >= 0) watches.splice(index, 1);
  });
}
