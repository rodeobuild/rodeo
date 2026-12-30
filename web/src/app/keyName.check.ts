// Checks the key names of keyName.ts with table-driven key presses: each layout's real key and code pairs, plain,
// with Shift, with ⌘ or Ctrl, and with Option. Run with: npx tsx src/app/keyName.check.ts

import { keyDigit, keyLetter, keyName, numberRowNames, observeKey, resetKeyLearning, typesWithAltGr } from "./keyName.ts";

type Mods = { shift?: boolean; alt?: boolean; meta?: boolean };
interface Press {
  readonly code: string;
  readonly key: string;
  readonly mods?: Mods;
  /** what keyName gives */
  readonly name: string | null;
}

function event(code: string, key: string, mods: Mods = {}) {
  return { code, key, altKey: !!mods.alt, shiftKey: !!mods.shift, metaKey: !!mods.meta, ctrlKey: false };
}

let failed = 0;
let passed = 0;
function check(ok: boolean, what: string): void {
  if (ok) passed++;
  else {
    failed++;
    console.log(`FAIL ${what}`);
  }
}

/**
 * A layout's presses. The first press of a group is one that types a Latin letter without Option, as a
 * person's first key does, so it is the press that teaches the layout (when a test wants none, it starts
 * with `teach: false`).
 */
function run(layout: string, presses: readonly Press[], teach: { readonly code: string; readonly key: string } | null): void {
  resetKeyLearning();
  if (teach) observeKey(event(teach.code, teach.key));
  for (const p of presses) {
    const got = keyName(event(p.code, p.key, p.mods));
    check(got === p.name, `${layout}: ${p.code} "${p.key}"${p.mods ? " " + JSON.stringify(p.mods) : ""} is ${JSON.stringify(p.name)}, got ${JSON.stringify(got)}`);
  }
}

// US QWERTY: the names are the keys as before (combinations were read from e.code)
run(
  "US QWERTY",
  [
    { code: "KeyZ", key: "z", mods: { meta: true }, name: "z" },
    { code: "KeyZ", key: "Z", mods: { meta: true, shift: true }, name: "z" },
    { code: "KeyZ", key: "Ω", mods: { alt: true }, name: "z" },
    { code: "KeyA", key: "a", mods: { meta: true }, name: "a" },
    { code: "Digit1", key: "1", mods: { meta: true }, name: "1" },
    { code: "Digit1", key: "!", mods: { meta: true, shift: true }, name: "1" },
    { code: "Digit8", key: "*", mods: { shift: true }, name: "8" },
    { code: "Equal", key: "=", mods: { meta: true }, name: "=" },
    { code: "Equal", key: "+", mods: { meta: true, shift: true }, name: "=" },
    { code: "Minus", key: "-", mods: { meta: true }, name: "-" },
    { code: "Minus", key: "_", mods: { meta: true, shift: true }, name: "-" },
    { code: "Minus", key: "–", mods: { alt: true }, name: "-" },
    { code: "Semicolon", key: ";", mods: { meta: true }, name: ";" },
    { code: "Semicolon", key: ":", mods: { meta: true, shift: true }, name: ";" },
    { code: "BracketLeft", key: "[", mods: { meta: true }, name: "[" },
    { code: "Slash", key: "/", mods: { meta: true }, name: "/" },
    { code: "Space", key: " ", name: " " },
    { code: "ArrowLeft", key: "ArrowLeft", name: "ArrowLeft" },
    { code: "ShiftLeft", key: "Shift", name: null },
    { code: "NumpadAdd", key: "+", name: "+" },
  ],
  { code: "KeyQ", key: "q" },
);

// French AZERTY (Mac and PC): the letters are on the keycaps, the digit row types symbols unshifted
const AZERTY_LETTERS: Press[] = [
  { code: "KeyW", key: "z", mods: { meta: true }, name: "z" },
  { code: "KeyZ", key: "w", mods: { meta: true }, name: "w" },
  { code: "KeyQ", key: "a", mods: { meta: true }, name: "a" },
  { code: "KeyA", key: "q", mods: { meta: true }, name: "q" },
  { code: "KeyS", key: "s", mods: { meta: true }, name: "s" },
  { code: "KeyJ", key: "j", name: "j" },
  { code: "KeyH", key: "h", mods: { shift: true }, name: "h" },
  { code: "KeyV", key: "V", mods: { meta: true, shift: true }, name: "v" },
  { code: "Semicolon", key: "m", mods: { meta: true }, name: "m" },
  { code: "KeyM", key: ",", mods: { meta: true }, name: "," },
  // Option: macOS gives a symbol, the letter is the layout's
  { code: "KeyQ", key: "≠", mods: { alt: true, meta: true }, name: "a" },
  { code: "KeyW", key: "Ω", mods: { alt: true, meta: true }, name: "z" },
  { code: "Semicolon", key: "µ", mods: { alt: true, meta: true }, name: "m" },
  // digits: physical, whatever Shift or the layout types there
  { code: "Digit1", key: "&", mods: { meta: true }, name: "1" },
  { code: "Digit1", key: "1", mods: { meta: true, shift: true }, name: "1" },
  { code: "Digit5", key: "(", mods: { meta: true }, name: "5" },
  { code: "Digit5", key: "5", mods: { shift: true }, name: "5" },
  { code: "Digit0", key: "à", name: "0" },
  { code: "Digit2", key: "é", mods: { meta: true }, name: "2" },
  // AZERTY PC: "-" sits on the 6 key, so ⌘- zooms out there
  { code: "Digit6", key: "-", mods: { meta: true }, name: "-" },
  { code: "Digit6", key: "6", mods: { meta: true, shift: true }, name: "6" },
  { code: "Equal", key: "=", mods: { meta: true }, name: "=" },
  { code: "Equal", key: "+", mods: { meta: true, shift: true }, name: "=" },
  { code: "Minus", key: ")", mods: { meta: true }, name: ")" },
];
// the Mac French layout types = at the Equal position too; the teaching press is the W key
run("French AZERTY", AZERTY_LETTERS, { code: "KeyW", key: "z" });
run("Belgian AZERTY", AZERTY_LETTERS.slice(0, 6), { code: "KeyQ", key: "a" });
// AZERTY presses taught on the keys: a first-ever Option press with nothing learned falls back to the position
run(
  "AZERTY first Option press (nothing taught)",
  [{ code: "KeyQ", key: "≠", mods: { alt: true }, name: "q" }],
  null,
);

// German and Swiss QWERTZ: Z and Y swap, + and - have keys of their own
const QWERTZ: Press[] = [
  { code: "KeyY", key: "z", mods: { meta: true }, name: "z" },
  { code: "KeyZ", key: "y", mods: { meta: true }, name: "y" },
  { code: "KeyZ", key: "y", mods: { meta: true, shift: true }, name: "y" },
  { code: "KeyY", key: "Z", mods: { meta: true, shift: true }, name: "z" },
  { code: "KeyA", key: "a", mods: { meta: true }, name: "a" },
  { code: "Slash", key: "-", mods: { meta: true }, name: "-" },
  { code: "BracketRight", key: "+", mods: { meta: true }, name: "+" },
  { code: "Digit1", key: "1", mods: { meta: true, shift: true }, name: "1" },
  { code: "Digit7", key: "/", mods: { meta: true, shift: true }, name: "/" },
  { code: "Digit7", key: "7", mods: { meta: true }, name: "7" },
  { code: "Semicolon", key: "ö", mods: { meta: true }, name: "ö" },
  { code: "Quote", key: "ä", mods: { meta: true }, name: "ä" },
  { code: "BracketLeft", key: "ü", mods: { meta: true }, name: "ü" },
  { code: "KeyY", key: "z", mods: { alt: true, meta: true }, name: "z" },
  { code: "KeyZ", key: "¬", mods: { alt: true, meta: true }, name: "y" },
];
run("German QWERTZ", QWERTZ, { code: "KeyY", key: "z" });

// Dvorak: the letters are not where QWERTY has them
run(
  "Dvorak",
  [
    { code: "KeyS", key: "o", mods: { meta: true }, name: "o" },
    { code: "KeyX", key: "q", mods: { meta: true }, name: "q" },
    { code: "KeyX", key: "≈", mods: { alt: true, meta: true }, name: "q" },
    { code: "Semicolon", key: "s", mods: { meta: true }, name: "s" },
  ],
  { code: "KeyS", key: "o" },
);

// Russian and Greek: no Latin letter, so the physical letter stays, as before
run(
  "Russian",
  [
    { code: "KeyZ", key: "я", mods: { meta: true }, name: "z" },
    { code: "KeyA", key: "ф", mods: { meta: true }, name: "a" },
    { code: "KeyZ", key: "Я", mods: { meta: true, shift: true }, name: "z" },
  ],
  null,
);
run(
  "Greek",
  [
    { code: "KeyZ", key: "ζ", mods: { meta: true }, name: "z" },
    { code: "KeyA", key: "α", mods: { meta: true }, name: "a" },
    { code: "KeyV", key: "ω", mods: { alt: true, meta: true }, name: "v" },
  ],
  null,
);

// letters and digits from keyLetter and keyDigit
resetKeyLearning();
check(keyLetter(event("KeyW", "z")) === "z", "keyLetter: AZERTY's W types z");
check(keyLetter(event("KeyZ", "Ω", { alt: true })) === "z", "keyLetter: Option+Z with nothing taught is the position");
check(keyLetter(event("Digit1", "1")) === null, "keyLetter: a digit is no letter");
check(keyDigit(event("Digit0", "à")) === "0", "keyDigit: AZERTY's unshifted 0 is 0");
check(numberRowNames(event("Digit2", "é")).join(" ") === "2 é", "numberRowNames: AZERTY's é is the 2 key, for a layout's number keys");
check(numberRowNames(event("Digit6", "-")).join(" ") === "- 6", "numberRowNames: AZERTY PC's - is that first, then 6");
check(numberRowNames(event("Digit2", "2")).length === 0, "numberRowNames: a key that types its digit needs no other name");
check(numberRowNames(event("KeyA", "a")).length === 0, "numberRowNames: a letter is no number-row key");
check(keyDigit(event("Numpad5", "5")) === "5", "keyDigit: a number-pad 5 types 5 (padView still reads the pad by position)");

// AltGr types "@" on a German PC, which some browsers call Ctrl+Alt+Q: a character, not a shortcut
const altGr = (key: string, on: boolean): KeyboardEvent =>
  ({ ...event("KeyQ", key, { alt: true }), ctrlKey: true, getModifierState: (m: string) => on && m === "AltGraph" }) as unknown as KeyboardEvent;
check(typesWithAltGr(altGr("@", true)), "AltGr+Q types a character");
check(!typesWithAltGr(altGr("q", false)), "Ctrl+Alt+Q is still a shortcut");

console.log(`${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
