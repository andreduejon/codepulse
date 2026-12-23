/** Text from outside (CI and pod logs) without what a terminal would act on. */

// CSI (colors, cursor moves), OSC (title, hyperlinks, clipboard), other ESC sequences, C0 controls except tab/newline,
// and C1 controls (U+0080–U+009F: a terminal may read U+009B as CSI, U+009D as OSC), each as the code point.
const TERMINAL_CONTROLS =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the purpose.
  /(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]|(?:\x1b\]|\x9d)[^\x07\x1b\x9c]*(?:\x07|\x1b\\|\x9c)?|\x1b[ -/]*[0-~]?|[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;

/** Remove terminal escape/control sequences from remote text (CI and pod logs) before display. */
export function stripTerminalControls(text: string): string {
  // Each sequence starts with one of these: most lines have none, and a search is cheaper than a replace.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the purpose.
  return /[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(text) ? text.replace(TERMINAL_CONTROLS, "") : text;
}
