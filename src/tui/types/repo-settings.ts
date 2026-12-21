/** What the app keeps of the open repository's settings, as the Menu, the providers and the Dashboard use them. */
import type { Accessor, Setter } from "solid-js";
import type { CopyPromptChange } from "../../core/copy-prompts";
import type { dashboardSettings } from "../../core/dashboard-settings";
import type { ProviderView } from "../../core/provider-model";
import type { CodepulseConfig } from "../../core/settings/config";
import type { SettingsPort } from "../../core/settings/port";
import type { SettingsOwner, SettingsSection } from "../../core/settings/provider-section";

export interface RepoSettings {
  /** A provider's settings, its defaults filled in. */
  of: <Settings extends SettingsSection>(definition: SettingsOwner<Settings>) => Accessor<Settings>;
  /** Changes a provider's settings (the Menu saves them itself). */
  set: <Settings extends SettingsSection>(definition: SettingsOwner<Settings>, next: Settings) => void;
  dashboard: Accessor<ReturnType<typeof dashboardSettings>>;
  setDashboard: Setter<ReturnType<typeof dashboardSettings>>;
  /**
   * Changes the Dashboard's settings and saves them for the open repository: its mode, from the footer or `p`. False
   * when the file couldn't be written: the change holds for this session only.
   */
  saveDashboard: (next: ReturnType<typeof dashboardSettings>) => boolean;
  /** The view this repository opens in, as Menu → Providers → Start in shows it. */
  startView: Accessor<ProviderView>;
  setStartView: Setter<ProviderView>;
  /** Menu → Repository → Preferences → Auto fast-forward: `f` and Auto fetch fast-forward too. */
  autoFastForward: Accessor<boolean>;
  setAutoFastForward: Setter<boolean>;
  /** Menu → Repository → Preferences → Tall blocks: a commit that starts several branches is a tall bar. */
  tallCommitBlocks: Accessor<boolean>;
  setTallCommitBlocks: Setter<boolean>;
  /** Menu → Repository → Preferences → Tooltips: a badge whose text is cut or that counts hidden ones shows the rest. */
  tooltips: Accessor<boolean>;
  setTooltips: Setter<boolean>;
  /** Menu → Repository → Preferences → Tooltip delay (ms): how long the mouse rests before a tooltip opens. */
  tooltipDelay: Accessor<number>;
  setTooltipDelay: Setter<number>;
  /** The app's name and group, for the project row and switching within the group. */
  display: Accessor<Pick<CodepulseConfig, "group" | "appName">>;
  setDisplay: Setter<Pick<CodepulseConfig, "group" | "appName">>;
  /**
   * Makes one change to the prompts the copies as JSON carry (Menu → Prompts): at once for the session, and in the
   * settings file. False when the file couldn't be written.
   */
  saveCopyPrompts: (change: CopyPromptChange) => boolean;
  /** A repository's config; what it ignores goes to Debug. */
  read: (path: string) => CodepulseConfig;
  /** Sets every preference from a repository's config, the graph's included (page size, all branches, intervals). */
  applyPreferences: (config: CodepulseConfig) => void;
  /** Reads the open repository's settings again, every one: `:reload`, the guided setup's Save, another repository. */
  reload: () => void;
  /** Where the settings are kept. */
  port: SettingsPort;
}
