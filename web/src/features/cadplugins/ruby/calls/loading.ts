// The host calls behind loading plug-ins (api/05_loading.rb, api/90_extension.rb): an extension's saved
// settings (Sketchup.read_default / write_default) and the list of extensions registered this session,
// for the page to show. No DOM: the page gives the saved settings store and the list through RubySide;
// without them the settings are kept in memory for the session and the list is kept on the side.

import { registerRubyCall, type RubySide } from "../bridge.ts";

/** An extension's saved setting, as text: `key` is the section and variable; `json` is the value as JSON. */
export interface RubyDefaults {
  get(key: string): string | null;
  set(key: string, json: string): void;
}

/** One extension registered this session, as the page lists it. */
export interface RubyExtensionInfo {
  /** the main file's path, as the extension gave it (under /plugins when relative) */
  readonly path: string;
  readonly name: string;
  readonly version: string;
  readonly creator: string;
  readonly description: string;
  /** whether its main file loaded */
  readonly loaded: boolean;
}

/** An importer an extension registered with Sketchup.register_importer (File > Import does not offer them yet). */
export interface RubyImporterInfo {
  readonly id: string;
  readonly description: string;
  readonly extension: string;
}

declare module "../bridge.ts" {
  interface RubySide {
    /** the page's saved settings (kept in localStorage); when missing, the session keeps them */
    defaults?: RubyDefaults;
    /** the extensions registered, in order; the page lists them */
    extensions?: RubyExtensionInfo[];
    /** the importers registered, in order; File > Import does not read them yet */
    importers?: RubyImporterInfo[];
  }
}

/** Settings kept for the session when the page gives no store. Shared by every Ruby the page starts. */
const sessionDefaults = new Map<string, string>();

const storeOf = (side: RubySide): RubyDefaults =>
  side.defaults ?? {
    get: (key) => sessionDefaults.get(key) ?? null,
    set: (key, json) => {
      sessionDefaults.set(key, json);
    },
  };

/** The key a setting is kept under: the section and the variable, as JSON so no pair can collide. */
const keyOf = (section: unknown, variable: unknown): string => JSON.stringify([String(section), String(variable)]);

registerRubyCall("default_read", (a, side) => storeOf(side).get(keyOf(a[0], a[1])));

registerRubyCall("default_write", (a, side) => {
  storeOf(side).set(keyOf(a[0], a[1]), String(a[2]));
  return true;
});

/** An extension registered (or loaded or failed to load): the page's list keeps one entry per main file. */
registerRubyCall("extension_registered", (a, side) => {
  const info: RubyExtensionInfo = {
    name: String(a[0]),
    version: String(a[1]),
    creator: String(a[2]),
    description: String(a[3]),
    loaded: a[4] === true,
    path: String(a[5]),
  };
  const list = (side.extensions ??= []);
  const at = list.findIndex((known) => known.path === info.path);
  if (at >= 0) list[at] = info;
  else list.push(info);
  return null;
});

/** An importer registered with Sketchup.register_importer: kept on the side, for when File > Import offers it. */
registerRubyCall("importer_register", (a, side) => {
  const info = (a[0] ?? {}) as Partial<Record<"id" | "description" | "extension", unknown>>;
  const importer: RubyImporterInfo = {
    id: String(info.id ?? ""),
    description: String(info.description ?? ""),
    extension: String(info.extension ?? ""),
  };
  (side.importers ??= []).push(importer);
  return true;
});
