const UI_OPEN = "\u{E000}";
const UI_CLOSE = "\u{E001}";
export const uiName = (name: string): string => `${UI_OPEN}${name}${UI_CLOSE}`;
export const plainNote = (note: string): string => note.replace(/[\u{E000}\u{E001}]/gu, "");
export const noteParts = (note: string): { text: string; ui: boolean }[] =>
  note
    .split(/(\u{E000}[^\u{E001}]*\u{E001})/u)
    .filter(part => part !== "")
    .map(part => (part.startsWith(UI_OPEN) ? { text: plainNote(part), ui: true } : { text: part, ui: false }));
