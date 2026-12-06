// The colour table of an Allplan project folder's animation.cfg (the format's §10.3): colour number
// to RGB. A body's record carries a colour number (u16 at 20 of its record header); this table says
// what colour that number is. Rodeo's reader doesn't read the project folder, so this table is
// read on request, from the file's bytes, and the caller decides what to do with it.
//
// The layout is not versioned by a field we can rely on: each entry is a name of the form `*N` in
// UTF-16 (its byte length first, as a u16), then a gap of 2 or 4 bytes, the u32 N, and R, G, B.
// The gap is the one that matches for most entries of the file, so both are tried. The code is a
// port of the Open BIM Suite's colour_table (LGPL-3.0-or-later), the same facts in TypeScript.

/** Colour number to RGB, as read from an animation.cfg. A number is in it only when the file has an entry for it. */
export type ColourTable = Map<number, [number, number, number]>;

function u16At(data: Uint8Array, at: number): number | undefined {
  return at >= 0 && at + 2 <= data.length ? data[at] | (data[at + 1] << 8) : undefined;
}

function u32At(data: Uint8Array, at: number): number | undefined {
  if (at < 0 || at + 4 > data.length) return undefined;
  return (data[at] | (data[at + 1] << 8) | (data[at + 2] << 16)) + data[at + 3] * 0x1000000;
}

/**
 * Reads the colour table of an animation.cfg. Never throws: a file with no readable entries gives
 * an empty table. The first entry for a number wins.
 */
export function readColourTable(data: Uint8Array): ColourTable {
  const digit = (at: number): boolean => at + 2 <= data.length && data[at] >= 0x30 && data[at] <= 0x39 && data[at + 1] === 0;
  // Each name: `*` then digits, in UTF-16, with its byte length (4 to 14, even) just before it.
  const names: Array<{ end: number; number: number }> = [];
  for (let name = 2; name < data.length - 3; name++) {
    if (data[name] !== 0x2a || data[name + 1] !== 0 || !digit(name + 2)) continue;
    const len = u16At(data, name - 2);
    if (len === undefined || len < 4 || len % 2 !== 0 || len > 14) continue;
    const end = name + len;
    let allDigits = true;
    let number = 0;
    for (let at = name + 2; at < end; at += 2) {
      if (!digit(at)) {
        allDigits = false;
        break;
      }
      number = number * 10 + (data[at] - 0x30);
    }
    if (!allDigits) continue;
    names.push({ end, number });
  }
  const matches = (gap: number): number => names.filter(({ end, number }) => u32At(data, end + gap) === number).length;
  const gaps: [number, number] = matches(4) > matches(2) ? [4, 2] : [2, 4];
  const table: ColourTable = new Map();
  for (const { end, number } of names) {
    if (number > 0xffff) continue;
    for (const gap of gaps) {
      if (u32At(data, end + gap) === number) {
        const at = end + gap + 4;
        if (at + 3 <= data.length && !table.has(number)) table.set(number, [data[at], data[at + 1], data[at + 2]]);
        break;
      }
    }
  }
  return table;
}
