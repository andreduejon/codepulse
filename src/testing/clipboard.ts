/**
 * The clipboard tests copy to (the preload's system port, tests/isolate-home.ts): nothing leaves the test. The real
 * tool would write over the clipboard of whoever runs the tests, and where it fails or is slow (Windows ARM64) the copy
 * goes on to the terminal's, OpenTUI's native clipboard, at a moment of its own: mid-draw it fails (`InvalidPhase`)
 * and takes the test's screen with it. A test that checks what was copied spies on `copy`, or gives its own port.
 */
export const testClipboard = {
  copy: (_text: string): boolean => true,
};
