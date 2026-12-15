import { For } from "solid-js";
import packageJson from "../../../package.json";
import { useQuit } from "../hooks/use-quit";
import { useT } from "../hooks/use-t";
import { useTerminalDimensions } from "../hooks/use-terminal-dimensions";
import { useModalKeys } from "../keyboard/dispatcher";
import { KeyHint } from "./key-hint";
import { LOGO_WIDTH } from "./logo-art";
import { ScreenLogo } from "./logo-banner";

interface ErrorScreenProps {
  error: string;
}

/**
 * Full-screen error display with the codepulse logo.
 *
 * Used for fatal startup errors (e.g. "Git is not installed") and
 * the "terminal too small" runtime fallback.
 *
 * q exits the application. No other keys are handled.
 */
export default function ErrorScreen(props: Readonly<ErrorScreenProps>) {
  const t = useT();
  const quit = useQuit();

  useModalKeys(e => {
    if (e.eventType === "release") return;
    if (e.name === "q") {
      quit();
    }
  });

  const errorLines = () => props.error.split("\n");
  // The logo's width, or the terminal's when it is narrower (the screen saying it is too small): never cut off.
  const dimensions = useTerminalDimensions();
  const width = () => Math.min(LOGO_WIDTH, dimensions().width);

  return (
    <box width="100%" height="100%" flexDirection="column" backgroundColor={t().backgroundPanel}>
      {/* Centered content area */}
      <box flexGrow={1} flexDirection="column" justifyContent="center" alignItems="center">
        <ScreenLogo />

        {/* Error section: as wide as the logo */}
        <box
          width={width()}
          flexDirection="column"
          backgroundColor={t().background}
          paddingX={1}
          paddingY={1}
          border={["left"]}
          borderStyle="single"
          borderColor={t().error}
        >
          <For each={errorLines()}>
            {(line: string, i: () => number) => (
              <box paddingX={4}>
                {i() === 0 ? (
                  <text wrapMode="word">
                    <strong>
                      <span>{line}</span>
                    </strong>
                  </text>
                ) : (
                  <text wrapMode="word" fg={t().foregroundMuted}>
                    {line}
                  </text>
                )}
              </box>
            )}
          </For>

          <box height={1} />

          {/* Version — bottom-right within card */}
          <box flexDirection="row" paddingX={4}>
            <box flexGrow={1} />
            <text wrapMode="none" fg={t().foregroundMuted}>
              {`v${packageJson.version}`}
            </text>
          </box>
        </box>

        {/* Spacer */}
        <box height={1} />

        {/* Footer hint */}
        <box flexDirection="row" width={width()} height={1}>
          <box flexGrow={1} />
          <KeyHint key="q" desc=" quit" onClick={quit} />
        </box>
      </box>
    </box>
  );
}
