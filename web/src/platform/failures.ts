// Files that would not open, put together by why. A report sent from the card after a failed open
// (features/feedback/check.ts) carries the file's name and the error the person was told; the
// server files it under the group this gives (server/src/feedback.ts), so the admin page can show
// how many people wait on each failure and tell them all once it is fixed. Two files fail the same
// way when their kind is the same and their errors differ only in numbers and names: "bad chunk 2
// at 0xad0" and "bad chunk 3 at 0x9a4" are one failure, while the year a Vectorworks file was saved
// in is kept, so 2010 and 2007 files are two.
//
// failureReason works out why a file didn't open, from the message the person was told: the counted
// reason the admin page shows (visits.ts "fail:<kind>:<reason>").

import type { FailReason } from "./protocol.ts";

export type Reason = FailReason;

/** "DWG": a file's kind, from its name ("file" when it has no extension). */
export function fileKind(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 && dot < name.length - 1 ? name.slice(dot + 1).toUpperCase() : "file";
}

/** `error` with the file's own name taken out, as the card sends it: the name is the person's, not the failure's. */
export function withoutName(error: string, name: string): string {
  let out = error;
  const base = name.replace(/\.[^.]+$/, "");
  for (const n of [name, base]) if (n.length >= 2) out = out.split(n).join("…");
  return out;
}

/** The group a failure is filed under: "VWX: bad chunk # at 0x#: truncated". */
export function failureGroup(kind: string, error: string): string {
  const text = error
    .replace(/[“"][^”"]{0,200}[”"]/g, "…")
    // an offset is marked first, so the numbers after it don't take its 0
    .replace(/\b0x[0-9a-f]+\b/gi, "\u0001")
    .replace(/\b[0-9a-f]{12,}\b/gi, "#")
    .replace(/\d+(?:[.,]\d+)*/g, (n) => (/^(19|20)\d\d$/.test(n) ? n : "#"))
    .replaceAll("\u0001", "0x#")
    .replace(/\s+/g, " ")
    .trim();
  return `${kind}: ${text}`.slice(0, 200);
}

/**
 * The rules, tried in this order; the first that matches a message gives its reason. Memory and a
 * reader's trap come first, since their messages also fit the looser rules after them. A version
 * named in a message ("version", "older", "AutoCAD 2.5") is an old version unless the message says
 * "newer" or "update Rodeo". Messages that name no version are told apart by their words only.
 */
const RULES: readonly (readonly [Reason, RegExp])[] = [
  ["empty", /opened with no walls, floors or other elements/i],
  ["memory", /out of memory|allocation failed|cannot enlarge memory|invalid (typed )?array (buffer )?length/i],
  ["stopped", /reader stopped on this file|\bunreachable\b|RuntimeError|memory access out of bounds|table index is out of bounds|function signature mismatch|^Aborted\(/i],
  ["locked", /password|encrypted|protected with|\blocked\b/i],
  ["network", /NetworkError|Failed to fetch|Load failed|download|HTTP \d{3}|connection|cut off|interrupted/i],
  ["newversion", /newer|update Rodeo|from a future/i],
  ["oldversion", /saved by Vectorworks \d{4}|older|from before|too early|Archicad \d+ or later|saved by Archicad \d|AutoCAD \d|version|before Archicad/i],
  ["toobig", /too (large|big|many|much)|more than [\d,.]+|over the (limit|cap)|limit of|\bcap\b/i],
  [
    "damaged",
    /truncat|damaged|corrupt|bad (chunk|record|pointer|string|group|element|tag|size|code|byte|number|bool|character|reference|\w+ (size|count))|past the end|runs past|size mismatch|unread bytes|not a multiple|not a whole number|zlib|gzip|snappy|unknown (record|tag|token|element|array|property|unit|layer|part|text|fill|SAB|handle|header|type|template|code)|out of order|out of range|back-reference|not an? [\w .-]+ file|not a [\w .-]+ (header|file|design)|no (class version chain|TCB)|not a finite|is not a number|infinite|unreadable|unexpected end|has no name|too short/i,
  ],
  ["notsupported", /can't (open|read|be read)|isn't read|is not read|not read|not supported|unsupported|not yet|reads? only|only [^.]* (read|known)|doesn't open|no reader/i],
];

/** Why a file didn't open, from the message the person was told (the card's error, or the toast's). */
export function failureReason(error: string): Reason {
  for (const [reason, rule] of RULES) if (rule.test(error)) return reason;
  return "other";
}
