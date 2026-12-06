/**
 * A screen's or a provider's name in what a click opens (`click to open the Info tab`), marked so a tooltip draws it as
 * UI: in the accent, underlined. The marks are private-use characters that take no cell; `plainNote` reads past them.
 */
const UI_OPEN = "\u{E000}";
const UI_CLOSE = "\u{E001}";
export const uiName = (name: string): string => `${UI_OPEN}${name}${UI_CLOSE}`;
/** A note as it reads, without the marks of its UI names. */
export const plainNote = (note: string): string => note.replace(/[\u{E000}\u{E001}]/gu, "");
/** A note's parts: plain text, and the UI names it marks. */
export const noteParts = (note: string): { text: string; ui: boolean }[] =>
  note
    .split(/(\u{E000}[^\u{E001}]*\u{E001})/u)
    .filter(part => part !== "")
    .map(part => (part.startsWith(UI_OPEN) ? { text: plainNote(part), ui: true } : { text: part, ui: false }));
