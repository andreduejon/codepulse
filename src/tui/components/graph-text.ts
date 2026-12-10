/** The graph's characters as the terminal draws them: colored, the commit's block bold. */
import type { TextChunk } from "@opentui/core";
import { RGBA, StyledText, TextAttributes } from "@opentui/core";
import type { GraphChar } from "../graph/render";

/**
 * Cache of RGBA objects keyed by hex color string. Graph colors come from
 * a small, fixed theme palette so this avoids repeated hex→RGBA parsing
 * inside the hot graphCharsToContent path.
 */
const rgbaCache = new Map<string, RGBA>();

function cachedRGBA(color: string): RGBA {
  let rgba = rgbaCache.get(color);
  if (!rgba) {
    rgba = RGBA.fromHex(color);
    rgbaCache.set(color, rgba);
  }
  return rgba;
}

/**
 * Convert an array of GraphChars into a StyledText object using the
 * OpenTUI core API. This bypasses JSX <span> modifiers which don't
 * work reliably inside <For>/<Show> control flow.
 *
 * Constructs TextChunk objects directly instead of routing through
 * fg()/bold() helper closures to avoid intermediate allocations.
 */
export function graphCharsToContent(chars: GraphChar[]): StyledText {
  // Neighbours of one colour and weight are one chunk: the terminal draws the same cells from a tenth of the chunks.
  const chunks: TextChunk[] = [];
  let last: TextChunk | undefined;
  let lastColor: string | undefined;
  for (const gc of chars) {
    const attributes = gc.bold ? TextAttributes.BOLD : 0;
    if (last && gc.color === lastColor && attributes === last.attributes) {
      last.text += gc.char;
      continue;
    }
    last = { __isChunk: true, text: gc.char, fg: cachedRGBA(gc.color), attributes };
    lastColor = gc.color;
    chunks.push(last);
  }
  return new StyledText(chunks);
}
