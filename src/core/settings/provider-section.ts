export interface SettingsSection {
  enabled?: boolean;
}

export interface SettingsOwner<Settings extends SettingsSection> {
  id: string;
  key: string;
  settings: ProviderSettingsDefinition<Settings>;
}

export interface SettingsReader {
  /** Records that a field's value was left out: `"providers.jenkins.jobs" must be an array, ignoring`. */
  warn: (field: string, problem: string) => void;
  text: (field: string, value: unknown, maxLength: number) => string | undefined;
  boolean: (field: string, value: unknown) => boolean | undefined;
  oneOf: <T>(field: string, value: unknown, options: readonly T[]) => T | undefined;
  list: (field: string, value: unknown) => readonly unknown[] | undefined;
}

export interface ProviderSettingsDefinition<Settings extends SettingsSection> {
  defaults: Settings;
  read(raw: Record<string, unknown>, reader: SettingsReader): Partial<Settings>;
  backfill?: readonly string[];
  missing?(existing: Partial<Settings>, defaults: Settings): Partial<Settings> | null;
}

export function sectionReader(path: string, key: string, warnings: string[]): SettingsReader {
  const warn = (field: string, problem: string) =>
    warnings.push(`${path}: "providers.${key}.${field}" ${problem}, ignoring`);
  return {
    warn,
    text: (field, value, maxLength) => {
      if (value === undefined) return undefined;
      if (typeof value !== "string") {
        warn(field, "must be a string");
        return undefined;
      }
      const trimmed = value.trim();
      if (trimmed.length === 0) return undefined;
      if (trimmed.length > maxLength) {
        warn(field, `must be at most ${maxLength} characters`);
        return undefined;
      }
      return trimmed;
    },
    boolean: (field, value) => {
      if (value === undefined) return undefined;
      if (typeof value === "boolean") return value;
      warn(field, "must be a boolean");
      return undefined;
    },
    oneOf: (field, value, options) => {
      if (value === undefined) return undefined;
      const found = options.find(option => option === value);
      if (found === undefined) warn(field, `must be one of ${options.join(", ")}`);
      return found;
    },
    list: (field, value) => {
      if (value === undefined) return undefined;
      if (Array.isArray(value)) return value;
      warn(field, "must be an array");
      return undefined;
    },
  };
}

export function definedFields<T extends object>(fields: T): T {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as T;
}

export function missingSettings<Settings extends SettingsSection>(
  definition: ProviderSettingsDefinition<Settings>,
  existing: Partial<Settings> | undefined,
): Partial<Settings> | null {
  const section: Partial<Settings> = existing ?? {};
  if (definition.missing) return definition.missing(section, definition.defaults);
  const keys = (definition.backfill ?? Object.keys(definition.defaults)) as (keyof Settings & string)[];
  // A default without a value (no trusted host) is never written: a field the file has but the app refused stays.
  const lacking = keys.filter(field => section[field] === undefined && definition.defaults[field] !== undefined);
  if (lacking.length === 0) return null;
  return Object.fromEntries(lacking.map(field => [field, definition.defaults[field]])) as Partial<Settings>;
}

export function settingsChanges<Settings extends object>(previous: Settings, next: Settings): Record<string, unknown> {
  const changes: Record<string, unknown> = {};
  for (const field of new Set([...Object.keys(previous), ...Object.keys(next)])) {
    const before = (previous as Record<string, unknown>)[field];
    const after = (next as Record<string, unknown>)[field];
    if (JSON.stringify(before) === JSON.stringify(after)) continue;
    changes[field] = after === undefined ? null : after;
  }
  return changes;
}
