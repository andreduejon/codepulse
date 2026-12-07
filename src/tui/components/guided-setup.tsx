import { MouseButton, type MouseEvent } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/solid";
import { type Accessor, createMemo, createSignal, For, type JSX, type Setter, Show } from "solid-js";
import packageJson from "../../../package.json";
import { type KnownRepoInfo, REPO_METADATA_MAX_LENGTH } from "../../core/settings/config";
import { appNameSuggestions, groupSuggestions, type Suggestion } from "../../core/settings/suggestions";
import { useT } from "../hooks/use-t";
import { useModalKeys } from "../keyboard/dispatcher";
import { DropdownField } from "./dropdown-field";
import { KeyHint, KeyHintSeparator } from "./key-hint";
import LogoBanner, { LOGO_WIDTH } from "./logo-banner";
import MessageBox from "./message-box";

/** What the setup writes: an empty one removes it. */
export interface GuidedSetupValues {
  group: string;
  appName: string;
}

export interface GuidedSetupProps {
  repoPath: string;
  remoteUrl: string;
  /** Every repository with settings: their groups are offered. */
  knownRepos: readonly KnownRepoInfo[];
  /** What this repository has now. */
  saved: { group?: string; appName?: string };
  /** Opened by itself, on a repository codepulse has no settings for. */
  firstRun: boolean;
  onSave: (values: GuidedSetupValues) => void;
  /** Back to the app, nothing written. */
  onClose: () => void;
}

/** The steps, in order. Each provider's comes later: Git, Dashboard, GitHub… before Save. */
const STEPS = ["App", "Save"] as const;
type Step = (typeof STEPS)[number];

/** A value the App step sets, and what the banner says of it. */
interface SetupField {
  label: string;
  placeholder: string;
  value: Accessor<string>;
  set: Setter<string>;
  suggestions: () => Suggestion[];
  explanation: string;
}

/** The hint column (`optional`), muted at the end of a row, as the Menu's hotkeys. */
const HINT_WIDTH = 9;
/** The value column, right-aligned before the hint. */
const VALUE_WIDTH = 30;
/** The rows the logo needs above the banner: hidden below, as the cache screen's is. */
const LOGO_MIN_HEIGHT = 34;

const clipLeft = (value: string, width: number) => (value.length <= width ? value : `…${value.slice(-(width - 1))}`);

/**
 * A guided setup of the repository, a step at a time: the App (its group and name), then Save, which lists what it
 * writes. Nothing is written before Save, and Esc goes back to the app without writing anything. It opens by itself on
 * a repository codepulse has no settings for, and again from Menu → Repository → Guided setup or `:setup`. Drawn as the
 * project list and the cache screen are, its rows as the Menu's: a label, its value, a muted hint. Enter edits a value,
 * with a ▾ list of what other repositories use. The banner above the card explains the row with the keyboard.
 */
export default function GuidedSetup(props: Readonly<GuidedSetupProps>) {
  const t = useT();
  const dimensions = useTerminalDimensions();

  const [step, setStep] = createSignal<Step>("App");
  const [row, setRow] = createSignal(0);
  const [editing, setEditing] = createSignal(false);
  const [hoveredRow, setHoveredRow] = createSignal<number | null>(null);
  const [hoveredStep, setHoveredStep] = createSignal<Step | null>(null);
  const [group, setGroup] = createSignal(props.saved.group ?? "");
  const [appName, setAppName] = createSignal(props.saved.appName ?? "");

  const fields: SetupField[] = [
    {
      label: "App name",
      placeholder: "Enter name…",
      value: appName,
      set: setAppName,
      suggestions: () => appNameSuggestions(props.repoPath, props.remoteUrl),
      explanation:
        "The name codepulse shows for this repository, above the graph and in the project list, in place of its folder's name.",
    },
    {
      label: "Group",
      placeholder: "Enter group…",
      value: group,
      set: setGroup,
      suggestions: () => groupSuggestions(props.knownRepos, props.repoPath),
      explanation:
        "Puts this repository with others of the same app or team. Their names show side by side above the graph, and shift ←/→ switches between them.",
    },
  ];
  const field = () => fields[row()];

  /** What Save changes: each value that differs from the saved one. */
  const changes = createMemo(() =>
    [
      { label: "App name", before: props.saved.appName?.trim() ?? "", after: appName().trim() },
      { label: "Group", before: props.saved.group?.trim() ?? "", after: group().trim() },
    ].filter(change => change.before !== change.after),
  );

  const goTo = (next: Step) => {
    setEditing(false);
    setStep(next);
  };
  const moveStep = (by: number) => {
    const at = STEPS.indexOf(step()) + by;
    if (at >= 0 && at < STEPS.length) goTo(STEPS[at]);
  };
  const save = () => props.onSave({ group: group().trim(), appName: appName().trim() });

  // While a value is edited, its field has the keys (it is newer, and modal).
  useModalKeys(event => {
    if (event.eventType === "release") return;
    const own = () => {
      event.preventDefault();
      event.stopPropagation();
    };
    if (event.name === "escape") {
      own();
      props.onClose();
    } else if (event.name === "tab") {
      own();
      moveStep(event.shift ? -1 : 1);
    } else if (step() === "App" && (event.name === "down" || event.name === "up")) {
      own();
      setRow(at => (at + (event.name === "down" ? 1 : fields.length - 1)) % fields.length);
    } else if (event.name === "return") {
      own();
      if (step() === "App") setEditing(true);
      else save();
    }
  });

  /** The banner above the card: what the row with the keyboard is for, or what Save does. */
  const banner = () =>
    step() === "Save"
      ? {
          title: "Save",
          message: props.firstRun
            ? "Writes the changes to codepulse's settings file. Until then, this setup opens each time codepulse opens this repository."
            : "Writes the changes to codepulse's settings file. Esc goes back to the app without saving.",
        }
      : { title: field().label, message: field().explanation };

  const footer = (): { key: string; desc: string; run?: () => void }[] => {
    if (editing())
      return [
        { key: "enter", desc: " confirm" },
        { key: "esc", desc: " cancel" },
      ];
    const back = { key: "esc", desc: " back", run: props.onClose };
    if (step() === "Save")
      return [
        { key: "enter", desc: " save", run: save },
        { key: "shift tab", desc: " App", run: () => goTo("App") },
        back,
      ];
    return [
      { key: "tab", desc: " Save", run: () => goTo("Save") },
      { key: "enter", desc: " edit", run: () => setEditing(true) },
      back,
    ];
  };

  /** A row's columns as the Menu draws them: the label, the value right-aligned, then the hint, muted. */
  const columns = (label: string, labelColor: string, value: JSX.Element, hint = "") => (
    <>
      <text flexGrow={1} flexShrink={1} wrapMode="none" truncate fg={labelColor}>
        {label}
      </text>
      <box width={VALUE_WIDTH} flexShrink={0} flexDirection="row" justifyContent="flex-end">
        {value}
      </box>
      <text flexShrink={0} width={HINT_WIDTH} wrapMode="none" fg={t().foregroundMuted}>
        {hint.padStart(HINT_WIDTH)}
      </text>
    </>
  );

  const header = (label: string) => (
    <box paddingX={4}>
      <text wrapMode="none" fg={t().accent}>
        <strong>{label}</strong>
      </text>
    </box>
  );

  return (
    <box width="100%" height="100%" flexDirection="column" backgroundColor={t().backgroundPanel}>
      <box flexGrow={1} flexDirection="column" justifyContent="center" alignItems="center">
        <Show when={dimensions().height >= LOGO_MIN_HEIGHT}>
          <LogoBanner />
          <box height={2} />
        </Show>

        <box width={LOGO_WIDTH}>
          <MessageBox kind="info" title={banner().title} message={banner().message} />
        </box>
        <box height={1} />

        <box
          width={LOGO_WIDTH}
          flexDirection="column"
          backgroundColor={t().background}
          paddingX={1}
          paddingY={1}
          border={["left"]}
          borderStyle="single"
          borderColor={t().accent}
        >
          <box flexDirection="row" height={1} paddingX={4}>
            <For each={STEPS}>
              {(name, at) => {
                const current = () => step() === name;
                const hovered = () => !current() && hoveredStep() === name;
                return (
                  <>
                    <Show when={at() > 0}>
                      <text wrapMode="none"> </text>
                    </Show>
                    {/* biome-ignore lint/a11y/noStaticElementInteractions: tab and shift tab move between steps. */}
                    {/* biome-ignore lint/a11y/useKeyWithMouseEvents: tab and shift tab move between steps. */}
                    <box
                      backgroundColor={
                        current() ? t().accent : hovered() ? t().backgroundElementActive : t().backgroundElement
                      }
                      onMouseOver={() => setHoveredStep(name)}
                      onMouseOut={() => setHoveredStep(null)}
                      onMouseDown={(event: MouseEvent) => {
                        if (event.button !== MouseButton.LEFT) return;
                        event.stopPropagation();
                        goTo(name);
                      }}
                    >
                      <text
                        selectable={false}
                        wrapMode="none"
                        fg={current() ? t().background : hovered() ? t().foreground : t().foregroundMuted}
                      >
                        {current() ? <strong>{` ${name} `}</strong> : ` ${name} `}
                      </text>
                    </box>
                  </>
                );
              }}
            </For>
          </box>
          <box height={1} />

          <Show when={step() === "App"}>
            {header("General")}
            <box flexDirection="row" height={1} paddingX={4}>
              {columns(
                "Repository",
                t().foreground,
                <text wrapMode="none" fg={t().foregroundMuted}>
                  {clipLeft(props.remoteUrl || "no remote", VALUE_WIDTH)}
                </text>,
              )}
            </box>
            <For each={fields}>
              {(entry, at) => {
                const selected = () => row() === at();
                const edited = () => selected() && editing();
                return (
                  // biome-ignore lint/a11y/noStaticElementInteractions: ↑/↓ and Enter do the same from the keyboard.
                  // biome-ignore lint/a11y/useKeyWithMouseEvents: ↑/↓ and Enter do the same from the keyboard.
                  <box
                    flexDirection="row"
                    height={1}
                    paddingX={4}
                    backgroundColor={selected() || hoveredRow() === at() ? t().backgroundElement : undefined}
                    onMouseOver={() => setHoveredRow(at())}
                    onMouseOut={() => setHoveredRow(null)}
                    onMouseDown={(event: MouseEvent) => {
                      if (event.button !== MouseButton.LEFT || edited()) return;
                      event.preventDefault();
                      // A click on the selected row edits it, as Enter does. Another's selects it.
                      setEditing(selected());
                      setRow(at());
                    }}
                  >
                    <Show
                      when={edited()}
                      fallback={columns(
                        entry.label,
                        selected() ? t().accent : t().foreground,
                        <text wrapMode="none" fg={entry.value() ? t().foreground : t().foregroundMuted}>
                          {clipLeft(entry.value() || entry.placeholder, VALUE_WIDTH)}
                        </text>,
                        "optional",
                      )}
                    >
                      <text flexGrow={1} flexShrink={1} wrapMode="none" truncate fg={t().accent}>
                        {entry.label}
                      </text>
                      <DropdownField
                        initial={entry.value()}
                        placeholder={entry.placeholder}
                        maxLength={REPO_METADATA_MAX_LENGTH}
                        width={VALUE_WIDTH + HINT_WIDTH}
                        suggestions={entry.suggestions()}
                        onSubmit={value => {
                          entry.set(value.trim());
                          setEditing(false);
                        }}
                        onCancel={() => setEditing(false)}
                      />
                    </Show>
                  </box>
                );
              }}
            </For>
          </Show>

          <Show when={step() === "Save"}>
            {header("Changes")}
            <Show
              when={changes().length > 0}
              fallback={
                <box paddingX={4}>
                  <text wrapMode="none" fg={t().foregroundMuted}>
                    Nothing to change
                  </text>
                </box>
              }
            >
              <For each={changes()}>
                {change => (
                  <box flexDirection="row" height={1} paddingX={4}>
                    {columns(
                      change.label,
                      t().foreground,
                      <text wrapMode="none" fg={t().foregroundMuted}>
                        {`${clipLeft(change.before || "none", 10)}  →  `}
                        <span style={{ fg: t().foreground }}>{clipLeft(change.after || "none", VALUE_WIDTH - 17)}</span>
                      </text>,
                    )}
                  </box>
                )}
              </For>
            </Show>
          </Show>

          <box height={1} />
          <box flexDirection="row" paddingX={4}>
            <box flexGrow={1} />
            <text wrapMode="none" fg={t().foregroundMuted}>
              {`v${packageJson.version}`}
            </text>
          </box>
        </box>

        <box height={1} />
        <box flexDirection="row" width={LOGO_WIDTH} height={1}>
          <box flexGrow={1} />
          <For each={footer()}>
            {(hint, at) => (
              <>
                <Show when={at() > 0}>
                  <KeyHintSeparator />
                </Show>
                <KeyHint key={hint.key} desc={hint.desc} onClick={hint.run} />
              </>
            )}
          </For>
        </box>
      </box>
    </box>
  );
}
