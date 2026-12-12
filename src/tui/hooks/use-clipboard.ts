import { useRenderer } from "@opentui/solid";
import type { Accessor } from "solid-js";
import { createSignal, onCleanup } from "solid-js";
import type { SystemPort } from "../../core/system";
import { useSystem } from "../context/ports";

/**
 * Cross-platform clipboard hook with "copied" feedback.
 *
 * Returns:
 *   - `copiedId()` — the identifier passed to the most recent successful copy,
 *     auto-clears to `null` after 1500 ms.
 *   - `copyToClipboard(text, id)` — copies the text and sets `copiedId` on
 *     success; false when it could not copy. Over SSH it goes through the terminal (OSC 52), so it lands in
 *     the clipboard of the machine in front of you, not the remote one's;
 *     locally the platform's tool copies it (the system port), and the
 *     terminal when the tool fails.
 *
 * The generic parameter `T` lets callers use a narrow string-union type as the
 * identifier (e.g. `CopyableField`) rather than plain `string`.
 */
/**
 * Copies text: over SSH through the terminal (OSC 52), so it lands on the machine in front of you; locally with the
 * platform's tool, the terminal when that fails. False when neither could.
 */
export function clipboardCopy(
  renderer: Pick<ReturnType<typeof useRenderer>, "capabilities" | "copyToClipboardOSC52">,
  system: Pick<SystemPort, "copyToClipboard">,
): (text: string) => boolean | Promise<boolean> {
  return text => {
    if (renderer.capabilities?.remote) return renderer.copyToClipboardOSC52(text);
    const copied = system.copyToClipboard(text);
    if (typeof copied === "boolean") return copied || renderer.copyToClipboardOSC52(text);
    // The tool ran and failed (an xclip without a display): the terminal copies it instead.
    return copied.then(ok => ok || renderer.copyToClipboardOSC52(text));
  };
}

export function useClipboard<T extends string = string>(): {
  copiedId: Accessor<T | null>;
  /** False when it could not copy, once known (a test's stand-in may say nothing). */
  copyToClipboard: (text: string, id: T) => unknown;
} {
  const [copiedId, setCopiedId] = createSignal<T | null>(null);
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;

  const copy = clipboardCopy(useRenderer(), useSystem());
  const copied = (id: T) => {
    setCopiedId(() => id);
    if (copiedTimer) clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => setCopiedId(null), 1500);
  };
  /** "Copied" shows once the text is in the clipboard: when the tool has ended well, or the terminal took it. */
  const copyToClipboard = (text: string, id: T): boolean | Promise<boolean> => {
    const result = copy(text);
    if (typeof result === "boolean") {
      if (result) copied(id);
      return result;
    }
    return result.then(ok => {
      if (ok) copied(id);
      return ok;
    });
  };

  onCleanup(() => {
    if (copiedTimer) clearTimeout(copiedTimer);
  });

  return { copiedId, copyToClipboard };
}
