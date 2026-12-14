/**
 * The platform's clipboard tool: macOS (`pbcopy`), Windows / WSL (`clip.exe`), Linux Wayland (`wl-copy`), Linux X11
 * (`xclip -selection clipboard`). What it prints is not shown (an `xclip` without a display would write over the
 * screen). Whether it copied: it ended well. False at once when it doesn't start, and when it hangs it is stopped
 * after 5 s.
 */
export function copyToClipboard(text: string): Promise<boolean> | false {
  try {
    let cmd: string[];
    if (process.platform === "darwin") cmd = ["pbcopy"];
    else if (process.platform === "win32") cmd = ["clip.exe"];
    // Wayland session: prefer wl-copy over xclip (xclip doesn't work on Wayland)
    else if (process.env.WAYLAND_DISPLAY) cmd = ["wl-copy"];
    else cmd = ["xclip", "-selection", "clipboard"];
    const stdin = process.platform === "win32" ? clipInput(text) : text;
    const proc = Bun.spawn(cmd, { stdin: new Response(stdin).body, stdout: "ignore", stderr: "ignore" });
    const killTimer = setTimeout(() => {
      try {
        proc.kill();
      } catch {}
    }, 5000);
    return proc.exited
      .then(code => code === 0)
      .catch(() => false)
      .finally(() => clearTimeout(killTimer));
  } catch {
    return false;
  }
}

/**
 * What `clip.exe` reads: UTF-16LE after a byte order mark, which it takes as Unicode whatever the console's code page.
 * Plain UTF-8 it reads in that code page, so `…`, `✓` and umlauts arrived garbled.
 */
export function clipInput(text: string): Uint8Array<ArrayBuffer> {
  return new Uint8Array(Buffer.from(`\uFEFF${text}`, "utf16le"));
}
