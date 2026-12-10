import type { TokenPort } from "./token";

export interface SystemPort {
  openUrl: (url: string | undefined) => void;
  tokens: TokenPort;
  copyToClipboard: (text: string) => boolean;
  homeDirectory: () => string;
  absolutePath: (path: string) => string;
  relaunch: (repoPath: string) => Promise<void>;
}
