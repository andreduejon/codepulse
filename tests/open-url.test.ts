import { expect, spyOn, test } from "bun:test";
import { openUrl } from "../src/adapters/system/open-url";

type Spawned = ReturnType<typeof Bun.spawn>;
/** A fake opener that ends with this code, or never (null). */
const opener = (code: number | null) =>
  ({ exited: code === null ? new Promise(() => {}) : Promise.resolve(code) }) as unknown as Spawned;

test("Windows browser opener keeps URL metacharacters out of executable script", async () => {
  const platform = Object.getOwnPropertyDescriptor(process, "platform");
  const spawn = spyOn(Bun, "spawn").mockImplementation(() => opener(0));
  try {
    Object.defineProperty(process, "platform", { value: "win32" });
    const url = "https://example.test/build?a=1&b=%22%26calc.exe";
    expect(await openUrl(url)).toBe(true);
    expect(spawn).toHaveBeenCalledWith(
      [
        "powershell.exe",
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Start-Process -FilePath $env:CODEPULSE_OPEN_URL",
      ],
      { env: { ...process.env, CODEPULSE_OPEN_URL: new URL(url).toString() }, stdout: "ignore", stderr: "ignore" },
    );
    expect(await openUrl("file:///tmp/test")).toBe(true);
    expect(spawn).toHaveBeenCalledTimes(1);
  } finally {
    if (platform) Object.defineProperty(process, "platform", platform);
    spawn.mockRestore();
  }
});

test("no browser opened: the opener missing, or failing; one still running has opened it", async () => {
  const url = "https://example.test/run/1";
  const missing = spyOn(Bun, "spawn").mockImplementation(() => {
    throw new Error("ENOENT");
  });
  try {
    expect(await openUrl(url)).toBe(false);
  } finally {
    missing.mockRestore();
  }
  const failing = spyOn(Bun, "spawn").mockImplementation(() => opener(3));
  try {
    expect(await openUrl(url)).toBe(false);
  } finally {
    failing.mockRestore();
  }
  const running = spyOn(Bun, "spawn").mockImplementation(() => opener(null));
  try {
    expect(await openUrl(url, 10)).toBe(true);
  } finally {
    running.mockRestore();
  }
});
