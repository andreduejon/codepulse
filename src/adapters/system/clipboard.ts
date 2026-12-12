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
    const proc = Bun.spawn(cmd, { stdin: new Response(text).body, stdout: "ignore", stderr: "ignore" });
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
