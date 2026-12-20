// The fonts installed on this computer, for the font lists. A browser can list them only where
// window.queryLocalFonts exists (Chromium: Chrome, Edge, Brave, and the desktop app on Windows, which
// runs on WebView2); Safari and the Mac app have no list, and the offer doesn't show there. The list
// is read on a click, after the user's permission, and its family names are kept in localStorage so
// the next visit offers them without asking again.

const KEY = "rodeo.installedFonts";

/** The family names read on this computer (from an earlier visit, or this one), sorted. */
let families: string[] = readKept();

/** Trimmed, non-empty family names, each once, in the order given. */
export function mergeFamilies(...lists: readonly (readonly string[])[]): string[] {
  const out: string[] = [];
  for (const list of lists) {
    for (const raw of list) {
      const name = raw.trim();
      if (name !== "" && !out.includes(name)) out.push(name);
    }
  }
  return out;
}

/** The family names read from the computer, sorted; empty until they are read. */
export function installedFamilies(): readonly string[] {
  return families;
}

/** Whether this browser can list the installed fonts at all. */
export function canListInstalledFonts(): boolean {
  return typeof window !== "undefined" && typeof (window as Window & { queryLocalFonts?: unknown }).queryLocalFonts === "function";
}

/** The offer shows where the list can be read and has not been read yet (here or in an earlier visit). */
export function installedFontsOffered(): boolean {
  return canListInstalledFonts() && families.length === 0;
}

/**
 * Reads the installed families and keeps them. Must run from a click (the browser asks the user's
 * permission the first time). Resolves to how many families came back, 0 when refused or none.
 */
export async function readInstalledFonts(): Promise<number> {
  if (!canListInstalledFonts()) return 0;
  try {
    const fonts = await (window as unknown as { queryLocalFonts(): Promise<{ family: string }[]> }).queryLocalFonts();
    const names = mergeFamilies(fonts.map((f) => f.family)).sort((a, b) => a.localeCompare(b));
    if (names.length === 0) return 0;
    families = names;
    try {
      localStorage.setItem(KEY, JSON.stringify(names));
    } catch {
      // private browsing or a full store: the list lasts this visit
    }
    return names.length;
  } catch {
    // refused, or the browser can't list them now
    return 0;
  }
}

function readKept(): string[] {
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(KEY);
    const v: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? mergeFamilies(v.filter((x): x is string => typeof x === "string")).sort((a, b) => a.localeCompare(b)) : [];
  } catch {
    return [];
  }
}
