import type { SystemPort } from "../../core/system";
import * as clipboard from "./clipboard";
import * as browser from "./open-url";
import * as process from "./relaunch";
import { terminalTokens } from "./token";

export function terminalSystem(): SystemPort {
  return {
    openUrl: url => browser.openUrl(url),
    tokens: terminalTokens,
    copyToClipboard: text => clipboard.copyToClipboard(text),
    homeDirectory: () => process.homeDirectory(),
    absolutePath: path => process.absolutePath(path),
    relaunch: repoPath => process.relaunch(repoPath),
  };
}
