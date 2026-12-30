// What a key press types, as the person's keyboard layout prints it. Shortcuts name keys by the letter, digit or
// symbol on the keycap: on an AZERTY keyboard ⌘Z is the key at the W position (e.code "KeyW"), on QWERTZ the Z
// key is at the Y position. So letters come from e.key when the layout gives a Latin letter, and only a layout
// without one (Cyrillic, Greek, Hebrew, Arabic) falls back to the physical position, as before.
//
// Option (Alt) on a Mac replaces e.key with a symbol ("√" for ⌥V) or a dead key, so with Alt the letter is what
// this layout gives for that key: the layout as the browser reports it (navigator.keyboard, Chromium only), else
// what an earlier press without Alt showed, else the known layout that the presses so far fit (QWERTY, AZERTY,
// QWERTZ, Dvorak). Only a press without Alt tells us anything, so a first-ever Option combination in Safari on an
// AZERTY keyboard falls back to the physical position.
//
// Digits are the physical number-row keys (⌘1 is the key labelled 1 on AZERTY too, which types "&" unshifted), and
// a typed "-", "=", "+" or "_" on a number-row key is that symbol (AZERTY PC's "-" sits on the 6 key). Symbols are
// the typed character, with Shift taken away where QWERTY would have it as a modifier ("+" is ⇧= on QWERTY), so
// ⇧⌘= keeps its meaning. Positions that are not letters (Space, arrows, the number pad, Tab) stay as they are.

/** Layouts the presses so far can be matched to: the letter each physical key types without Shift or Option. */
const LAYOUTS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  qwerty: letterRows("qwertyuiop", "asdfghjkl", "zxcvbnm"),
  azerty: { ...letterRows("azertyuiop", "qsdfghjkl", "wxcvbn"), Semicolon: "m" },
  qwertz: letterRows("qwertzuiop", "asdfghjkl", "yxcvbnm"),
  dvorak: {
    KeyR: "p", KeyT: "y", KeyY: "f", KeyU: "g", KeyI: "c", KeyO: "r", KeyP: "l",
    KeyA: "a", KeyS: "o", KeyD: "e", KeyF: "u", KeyG: "i", KeyH: "d", KeyJ: "h", KeyK: "t", KeyL: "n",
    KeyX: "q", KeyC: "j", KeyV: "k", KeyB: "x", KeyN: "b", KeyM: "m",
    Semicolon: "s", Comma: "w", Period: "v", Slash: "z",
  },
};

/**
 * The letters of the three letter rows by physical key: KeyQ.. KeyP, KeyA.. KeyL, KeyZ.. KeyM, one character each.
 * The top row is the one that starts from KeyQ, so Dvorak's top row (pyfgcrl) fills KeyQ.. only as far as it goes.
 */
function letterRows(top: string, middle: string, bottom: string): Record<string, string> {
  const out: Record<string, string> = {};
  const rows: [string, string[]][] = [
    [top, ["KeyQ", "KeyW", "KeyE", "KeyR", "KeyT", "KeyY", "KeyU", "KeyI", "KeyO", "KeyP"]],
    [middle, ["KeyA", "KeyS", "KeyD", "KeyF", "KeyG", "KeyH", "KeyJ", "KeyK", "KeyL"]],
    [bottom, ["KeyZ", "KeyX", "KeyC", "KeyV", "KeyB", "KeyN", "KeyM"]],
  ];
  for (const [letters, codes] of rows) {
    [...letters].forEach((ch, i) => {
      const code = codes[i];
      if (code !== undefined && /^[a-z]$/i.test(ch)) out[code] = ch;
    });
  }
  return out;
}

/** The symbols on the keys that shortcuts use, by physical key, as a US keyboard prints them unshifted. */
const PLACE_SYMBOLS: Readonly<Record<string, string>> = {
  Equal: "=",
  Minus: "-",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Semicolon: ";",
  Backslash: "\\",
  BracketLeft: "[",
  BracketRight: "]",
  Backquote: "`",
};

/** The character a Shift-typed symbol stands for on a US keyboard (⇧= types "+", so "+" is ⇧=). */
const UNSHIFTED: Readonly<Record<string, string>> = {
  "+": "=",
  _: "-",
  "?": "/",
  ":": ";",
  '"': "'",
  "<": ",",
  ">": ".",
  "{": "[",
  "}": "]",
  "|": "\\",
  "~": "`",
};

/** The symbols QWERTY's Shift types on the number row: a number-row key typed as one of these is its digit. */
const US_SHIFTED_DIGITS = "!@#$%^&*()";

/** The symbols a number-row key types as the zoom keys: "-" on AZERTY PC's 6, "=" and "+" where they share a key. */
const NUMBER_ROW_SYMBOLS = new Set(["-", "=", "+", "_"]);

/** What the browser reports for each physical key, where it does (Chromium): filled once by loadLayoutMap. */
let reported: ReadonlyMap<string, string> | null = null;
/** The Latin letter each physical key typed in presses without Option, by its code. */
const learned = new Map<string, string>();
/** The layouts the presses so far fit, by name. */
let candidates = new Set(Object.keys(LAYOUTS));

const LATIN_LETTER = /^[a-z]$/;

/** Whether `s` is one Latin letter, in either case. */
function isLatinLetter(s: string): boolean {
  return s.length === 1 && LATIN_LETTER.test(s.toLowerCase());
}

/** The Latin letter a physical key types in this layout, or null when none is known. */
function letterOfCode(code: string): string | null {
  const fromReport = reported?.get(code);
  if (fromReport !== undefined) return fromReport;
  const seen = learned.get(code);
  if (seen !== undefined) return seen;
  let found: string | null = null;
  for (const name of candidates) {
    const letter = LAYOUTS[name]?.[code];
    if (letter === undefined) continue;
    if (found !== null && found !== letter) return null;
    found = letter;
  }
  return found;
}

/**
 * Learns from a key press. A press without Option that types a Latin letter says what this layout gives for
 * its physical key, and which known layouts still fit. Call it on every keydown.
 */
export function observeKey(e: Pick<KeyboardEvent, "code" | "key" | "altKey">): void {
  if (e.altKey || !isLatinLetter(e.key)) return;
  const letter = e.key.toLowerCase();
  const code = e.code;
  const isLetterKey = code.startsWith("Key") || code in PLACE_SYMBOLS;
  if (!isLetterKey) return;
  learned.set(code, letter);
  const next = new Set<string>();
  for (const name of candidates) if (LAYOUTS[name]?.[code] === letter) next.add(name);
  if (next.size > 0) candidates = next;
}

/**
 * Reads the browser's layout map where it has one (Chromium's navigator.keyboard.getLayoutMap). Other browsers
 * keep to what presses showed. Call once at start; the page works without it.
 */
export async function loadLayoutMap(): Promise<void> {
  const keyboard = (navigator as Navigator & { keyboard?: { getLayoutMap?: () => Promise<Map<string, string>> } }).keyboard;
  if (!keyboard?.getLayoutMap) return;
  try {
    const map = await keyboard.getLayoutMap();
    const out = new Map<string, string>();
    for (const [code, key] of map) if (isLatinLetter(key)) out.set(code, key.toLowerCase());
    if (out.size > 0) reported = out;
  } catch {
    // not allowed here: presses tell the layout
  }
}

/** Test hook: forget what presses taught, as a fresh page starts. */
export function resetKeyLearning(): void {
  learned.clear();
  candidates = new Set(Object.keys(LAYOUTS));
  reported = null;
}

/**
 * The letter (lower case) a key press types, or null for a key that is not a letter. A Latin letter the press
 * types is that letter. With Option, or a layout that gives no Latin letter (Cyrillic, Greek), the physical key's
 * letter in this layout, else its position's letter (KeyZ is "z").
 */
export function keyLetter(e: Pick<KeyboardEvent, "code" | "key" | "altKey">): string | null {
  if (!e.altKey && isLatinLetter(e.key)) return e.key.toLowerCase();
  const isKeyCode = e.code.startsWith("Key") && e.code.length === 4;
  if (!isKeyCode && !(e.code in PLACE_SYMBOLS)) return null;
  // a symbol the layout types on this key (the "/" of Shift+7 on QWERTZ, "," on AZERTY's M) is not a letter
  if (!e.altKey && e.key.length === 1 && !/\p{L}/u.test(e.key)) return null;
  const letter = letterOfCode(e.code);
  if (letter !== null) return letter;
  return isKeyCode ? e.code.slice(3).toLowerCase() : null;
}

/** The digit a key press types, by its physical number-row or number-pad key; null for other keys. Numpad keys are position keys, see padView. */
export function keyDigit(e: Pick<KeyboardEvent, "code" | "key">): string | null {
  if (/^Digit\d$/.test(e.code)) return e.code.slice(5);
  return /^[0-9]$/.test(e.key) ? e.key : null;
}

/**
 * What a number-row key pressed without Shift can be named, first choice first: its digit by its place, then what it
 * types (AZERTY's "é" is the 2 key, and Vectorworks takes it for 2 there). A key that types one of the zoom symbols
 * (AZERTY PC's "-") is that first. Empty for other keys, with Shift, and where it types its own digit.
 */
export function numberRowNames(e: Pick<KeyboardEvent, "code" | "key" | "shiftKey">): string[] {
  if (e.shiftKey || !/^Digit\d$/.test(e.code) || /^[0-9]$/.test(e.key)) return [];
  const digit = e.code.slice(5);
  return NUMBER_ROW_SYMBOLS.has(e.key) ? [e.key, digit] : [digit, e.key];
}

/**
 * The symbol a key press types for a shortcut, or null. Shift is taken away from a typed symbol QWERTY would have
 * as ⇧ (⇧= types "+"), so the shortcut keeps its Shift. Option or a non-printing key gives the symbol by its place.
 */
export function keySymbol(e: Pick<KeyboardEvent, "code" | "key" | "altKey" | "shiftKey">): string | null {
  const place = PLACE_SYMBOLS[e.code] ?? null;
  if (e.altKey) return place;
  if (e.key.length !== 1) return place;
  if (/^[0-9]$/.test(e.key) || isLatinLetter(e.key)) return null;
  if (e.shiftKey && UNSHIFTED[e.key] !== undefined) return UNSHIFTED[e.key] ?? null;
  return e.key;
}

/**
 * The key a press is named by, as the menus and the shortcuts name it: a lower-case letter, a digit, or a symbol;
 * the key's own name for the others ("Space", "ArrowLeft", "Escape"); null for a lone modifier or a dead key.
 * Option makes e.key a symbol, so a letter then comes from keyLetter.
 */
export function keyName(e: Pick<KeyboardEvent, "code" | "key" | "altKey" | "shiftKey">): string | null {
  if (e.code.startsWith("Numpad")) return e.key.length === 1 ? e.key : e.code;
  const letter = keyLetter(e);
  if (letter !== null) return letter;
  if (/^Digit\d$/.test(e.code)) {
    // a zoom symbol on a number-row key wins (AZERTY PC's "-"), and so does a symbol Shift types there that is not
    // QWERTY's shifted digit (QWERTZ's ⇧7 types "/"); any other key is its physical digit
    if (!e.altKey && NUMBER_ROW_SYMBOLS.has(e.key)) return e.key;
    if (!e.altKey && e.shiftKey && e.key.length === 1 && !US_SHIFTED_DIGITS.includes(e.key) && !/^[0-9]$/.test(e.key)) return e.key;
    return e.code.slice(5);
  }
  if (e.code in PLACE_SYMBOLS) return keySymbol(e);
  if (e.key === "Dead" || e.key === "Unidentified" || e.key === "Shift" || e.key === "Control" || e.key === "Alt" || e.key === "Meta") return null;
  return e.key;
}

/**
 * Whether the press types a character with AltGr (Windows and Linux: "@", "#", "[" and "€" on AZERTY and QWERTZ).
 * Some browsers report it as Ctrl and Alt together, which would otherwise read as a shortcut while typing.
 */
export function typesWithAltGr(e: KeyboardEvent): boolean {
  return e.key.length === 1 && e.getModifierState?.("AltGraph") === true;
}

/** The menu notation of a key press's name: the letter in capitals ("Z"), anything else as it is. */
export function keyLabel(name: string): string {
  return name.length === 1 ? name.toUpperCase() : name;
}
