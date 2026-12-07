import { MouseButton, type MouseEvent } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/solid";
import { type Accessor, createMemo, createSignal, For, type Setter, Show } from "solid-js";
import packageJson from "../../../package.json";
import { type KnownRepoInfo, REPO_METADATA_MAX_LENGTH } from "../../core/settings/config";
import { appNameSuggestions, groupSuggestions, type Suggestion } from "../../core/settings/suggestions";
import { useSystem } from "../context/system";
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
  /** Opened by itself, on a repository codepulse has no settings for: it welcomes. */
  firstRun: boolean;
  onSave: (values: GuidedSetupValues) => void;
  /** Back to the app, nothing written. */
  onClose: () => void;
}

/** The steps, in order. Each provider's comes later: Git, Dashboard, GitHub… before Save. */
const STEPS = ["App", "Save"] as const;
type Step = (typeof STEPS)[number];

/** A field of a step, and what the banner says of it. */
interface SetupField {
  label: string;
  placeholder: string;
  value: Accessor<string>;
  set: Setter<string>;
  suggestions: () => Suggestion[];
  /** The open list with nothing to offer. */
  empty: string;
  explanation: string;
}

/** The fields' labels, and the space after them. */
const LABEL_WIDTH = 12;
/** The card's rows: its border, its padding, and theirs. */
const CARD_INNER_WIDTH = LOGO_WIDTH - 1 - 2 - 8;
/** The rows the logo needs above the banner: hidden below, as the cache screen's is. */
const LOGO_MIN_HEIGHT = 36;

/** `~` for the home folder. */
const shortPath = (path: string, home: string) =>
  home && path.startsWith(home) ? `~${path.slice(home.length)}` : path;

/**
 * A guided setup of the repository, a step at a time: the App (its group and name), then Save, which lists what it
 * writes. Nothing is written before Save, and Esc goes back to the app without writing anything. It opens by itself on
 * a repository codepulse has no settings for, and again from Menu → Repository → Guided setup or `:setup`. Each field
 * offers what other repositories use in its ▾ list, taken only when picked. Drawn as the project list and the cache
 * screen are: the logo, a banner explaining the field with the keyboard, and the card.
 */
export default function GuidedSetup(props: Readonly<GuidedSetupProps>) {
  const t = useT();
  const system = useSystem();
  const dimensions = useTerminalDimensions();

  const [step, setStep] = createSignal<Step>("App");
  const [row, setRow] = createSignal(0);
  const [listOpen, setListOpen] = createSignal(false);
  const [group, setGroup] = createSignal(props.saved.group ?? "");
  const [appName, setAppName] = createSignal(props.saved.appName ?? "");

  const folder = () => props.repoPath.split(/[\\/]/).filter(Boolean).pop() ?? props.repoPath;
  const fields: SetupField[] = [
    {
      label: "Group",
      placeholder: "Enter group…",
      value: group,
      set: setGroup,
      suggestions: () => groupSuggestions(props.knownRepos, props.repoPath),
      empty: "No other repository has a group.",
      explanation:
        "Puts this repository with others of the same app or team. Their names show side by side above the graph, and shift ←/→ switches between them. Optional.",
    },
    {
      label: "App name",
      placeholder: "Enter name…",
      value: appName,
      set: setAppName,
      suggestions: () => appNameSuggestions(props.repoPath, props.remoteUrl),
      empty: "No name to suggest. Type one.",
      explanation:
        "The name codepulse shows for this repository, above the graph and in the project list, in place of its folder's name. Optional.",
    },
  ];
  const field = () => fields[row()];

  /** What Save changes: each field whose value differs from the saved one. */
  const changes = createMemo(() =>
    [
      { label: "Group", before: props.saved.group?.trim() ?? "", after: group().trim() },
      { label: "App name", before: props.saved.appName?.trim() ?? "", after: appName().trim() },
    ].filter(change => change.before !== change.after),
  );

  const fieldWidth = CARD_INNER_WIDTH - LABEL_WIDTH;
  const heading = () =>
    props.firstRun ? "Welcome to your git graph visualizer!" : `Set up ${appName().trim() || folder()}`;

  const goTo = (next: Step) => {
    setListOpen(false);
    setStep(next);
  };
  const moveStep = (by: number) => {
    const at = STEPS.indexOf(step()) + by;
    if (at >= 0 && at < STEPS.length) goTo(STEPS[at]);
  };
  const save = () => props.onSave({ group: group().trim(), appName: appName().trim() });

  // The open list has the keys before these (it is newer): ↑/↓ and Enter choose in it, Esc closes it.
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
      if (step() === "App") setListOpen(true);
      else save();
    }
  });

  /** The banner above the card: what the field with the keyboard is for, or what Save does. */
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
    if (listOpen())
      return [
        { key: "enter", desc: " pick" },
        { key: "esc", desc: " close" },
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
      { key: "enter", desc: " suggestions", run: () => setListOpen(true) },
      back,
    ];
  };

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
                return (
                  <>
                    <Show when={at() > 0}>
                      <text wrapMode="none"> </text>
                    </Show>
                    {/* biome-ignore lint/a11y/noStaticElementInteractions: tab and shift tab move between steps. */}
                    <box
                      backgroundColor={current() ? t().accent : t().backgroundElement}
                      onMouseDown={(event: MouseEvent) => {
                        if (event.button !== MouseButton.LEFT) return;
                        event.stopPropagation();
                        goTo(name);
                      }}
                    >
                      <text selectable={false} wrapMode="none" fg={current() ? t().background : t().foregroundMuted}>
                        {current() ? <strong>{` ${name} `}</strong> : ` ${name} `}
                      </text>
                    </box>
                  </>
                );
              }}
            </For>
          </box>
          <box height={1} />
          <box paddingX={4}>
            <text wrapMode="word" fg={t().accent}>
              <strong>{heading()}</strong>
            </text>
          </box>
          <box paddingX={4}>
            <text wrapMode="none" truncate fg={t().foregroundMuted}>
              {shortPath(props.repoPath, system.homeDirectory())}
            </text>
          </box>
          <box height={1} />

          <Show when={step() === "App"}>
            <box paddingX={4}>
              <text wrapMode="word" fg={t().foregroundMuted}>
                {props.firstRun
                  ? "codepulse shows the Git graph and, beside each commit, what CI, deployments and scans say. A few steps set it up. Nothing is saved before the last."
                  : "A few steps set up this repository. Nothing is saved before the last."}
              </text>
            </box>
            <box height={1} />
            <For each={fields}>
              {(entry, at) => {
                const selected = () => row() === at();
                return (
                  // biome-ignore lint/a11y/noStaticElementInteractions: ↑/↓ moves between fields.
                  <box
                    flexDirection="row"
                    height={1}
                    paddingX={4}
                    backgroundColor={selected() ? t().backgroundElement : undefined}
                    onMouseDown={(event: MouseEvent) => {
                      if (event.button !== MouseButton.LEFT) return;
                      setRow(at());
                    }}
                  >
                    <text
                      width={LABEL_WIDTH}
                      flexShrink={0}
                      wrapMode="none"
                      fg={selected() ? t().accent : t().foreground}
                    >
                      {entry.label}
                    </text>
                    <DropdownField
                      value={entry.value()}
                      onInput={entry.set}
                      placeholder={entry.placeholder}
                      maxLength={REPO_METADATA_MAX_LENGTH}
                      width={fieldWidth}
                      focused={selected()}
                      suggestions={entry.suggestions()}
                      open={selected() && listOpen()}
                      onOpenChange={setListOpen}
                      empty={entry.empty}
                      onFocus={() => {
                        if (!selected()) setListOpen(false);
                        setRow(at());
                      }}
                    />
                  </box>
                );
              }}
            </For>
          </Show>

          <Show when={step() === "Save"}>
            <box paddingX={4}>
              <text wrapMode="word" fg={t().foregroundMuted}>
                {changes().length > 0
                  ? "Save writes these to the settings file."
                  : props.firstRun
                    ? "Nothing to change. Save keeps the defaults."
                    : "Nothing changed."}
              </text>
            </box>
            <Show when={changes().length > 0}>
              <box height={1} />
            </Show>
            <For each={changes()}>
              {change => (
                <box flexDirection="row" height={1} paddingX={4}>
                  <text width={LABEL_WIDTH} flexShrink={0} wrapMode="none" fg={t().foreground}>
                    {change.label}
                  </text>
                  <text flexShrink={1} wrapMode="none" truncate fg={t().foregroundMuted}>
                    {change.before || "none"}
                    {"  →  "}
                    <span style={{ fg: change.after ? t().accent : t().foregroundMuted }}>
                      {change.after || "none"}
                    </span>
                  </text>
                </box>
              )}
            </For>
            <Show when={props.firstRun}>
              <box height={1} />
              <box paddingX={4}>
                <text wrapMode="none" fg={t().accent}>
                  <strong>Handy keys to remember</strong>
                </text>
              </box>
              <box paddingX={4}>
                <text wrapMode="none" fg={t().foregroundMuted}>
                  {"?  see what you can do"}
                </text>
              </box>
              <box paddingX={4}>
                <text wrapMode="none" fg={t().foregroundMuted}>
                  {"m  tweak your setup, and open this again"}
                </text>
              </box>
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
