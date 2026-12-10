/** How long the opener may take to say it failed: one still running then has opened a browser (or is one). */
const OPENER_WAIT_MS = 3000;

/**
 * Opens an http(s) address in the browser: `open`, PowerShell's `Start-Process` or `xdg-open`. False when no browser
 * opened: the opener is missing (over SSH, a server without a desktop) or said it failed. Anything else, or no
 * address, does nothing, which is no failure.
 */
export async function openUrl(url: string | undefined, waitMs = OPENER_WAIT_MS): Promise<boolean> {
  if (!url) return true;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return true;
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return true;

  let opener: ReturnType<typeof Bun.spawn>;
  try {
    if (process.platform === "darwin") {
      opener = Bun.spawn(["open", parsed.toString()], { stdout: "ignore", stderr: "ignore" });
    } else if (process.platform === "win32") {
      opener = Bun.spawn(
        [
          "powershell.exe",
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "Start-Process -FilePath $env:CODEPULSE_OPEN_URL",
        ],
        { env: { ...process.env, CODEPULSE_OPEN_URL: parsed.toString() }, stdout: "ignore", stderr: "ignore" },
      );
    } else {
      opener = Bun.spawn(["xdg-open", parsed.toString()], { stdout: "ignore", stderr: "ignore" });
    }
  } catch {
    // No opener on this machine.
    return false;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stillRunning = new Promise<null>(resolve => {
    timer = setTimeout(() => resolve(null), waitMs);
  });
  const code = await Promise.race([opener.exited, stillRunning]);
  clearTimeout(timer);
  return code === null || code === 0;
}
