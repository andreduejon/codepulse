import type { TokenPort } from "./token";

/** The machine around the app: the browser, the clipboard, the home folder, the process, and the environment. */
export interface SystemPort {
  /**
   * Opens an http(s) address in the browser; anything else, or no address, does nothing. False when no browser opened
   * (none on this machine, over SSH): the app copies the address instead and says so.
   */
  openUrl: (url: string | undefined) => Promise<boolean>;
  /** Providers' tokens, from a variable or a command: the Menu says whether each is set up. */
  tokens: TokenPort;
  /**
   * Copies text to the clipboard: whether it did, once known (a tool that runs answers when it ends). False when the
   * platform has no tool for it.
   */
  copyToClipboard: (text: string) => boolean | Promise<boolean>;
  /** The user's home folder, for `~` in paths typed or shown. */
  homeDirectory: () => string;
  /** A typed path made absolute, against the folder codepulse started in. */
  absolutePath: (path: string) => string;
  /** Starts codepulse again on another repository in place of this one; call it once the screen is given back. */
  relaunch: (repoPath: string) => Promise<void>;
}
