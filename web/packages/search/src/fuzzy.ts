// Fuzzy matching for Search Everything. A query matches a text by one of six tiers, best
// first; each tier scores in its own band (7000, 6000, 5000, 4000, 3000, 2000 and up), and a
// bonus inside the band never reaches the next one, so a better tier always wins:
//
//   7  the text equals the query (case-insensitive, a trailing "…" aside)
//   6  the last part of a "Menu › Item" label equals the query
//   5  the query, as one run, starts a word of the text ("Wall", "Wall Join", "Walls")
//   4  each word of the query starts a word of the text, in order ("edit copy" → "Edit › Copy")
//   3  the query, as one run, occurs inside a word ("unroll" contains "roll")
//   2  a scattered subsequence, only when it is not too scattered (see scatteredTier)
//
// Spaces in the query are ignored for tiers 2, 3 and 5, so "edit copy" still finds "Edit › Copy"
// by its words. Pure: no DOM, so the check script runs it in node.

import { NO_WASM } from "@rodeo.build/format";
import { wasm } from "./wasm.ts";

export interface FuzzyMatch {
  /** higher is a better match */
  readonly score: number;
  /** [start, end) ranges of the text the query matched, for highlighting */
  readonly ranges: readonly (readonly [number, number])[];
}

/** Characters after which a word starts. */
const SEPARATORS = " \t›-_/.,:;()[]&+'\"";

/** The separator between the parts of a menu label. */
const PART_SEPARATOR = "›";

/** How many word starts the first query character of a scattered match is tried from. */
const MAX_STARTS = 8;

/** The band each tier scores in. A bonus inside a band stays below 1000. */
const BAND = { exact: 7000, lastPart: 6000, wordRun: 5000, words: 4000, initials: 3500, inside: 3000, scattered: 2000 } as const;

/** Whether a score is a scattered match's: letters in order but not a run or a word's start. */
export function isScattered(score: number): boolean {
  return score >= BAND.scattered && score < BAND.inside;
}

function isWordStart(text: string, i: number): boolean {
  if (i === 0) return true;
  const prev = text[i - 1];
  if (SEPARATORS.includes(prev)) return true;
  const cur = text[i];
  // a lower-case letter followed by an upper-case one: "fillColour" starts at "C"
  return prev === prev.toLowerCase() && prev !== prev.toUpperCase() && cur !== cur.toLowerCase();
}

/** Where the last part of a "Menu › Item" label starts (0 when the text has no separator). */
function lastPartStart(text: string): number {
  const at = text.lastIndexOf(PART_SEPARATOR);
  if (at === -1) return 0;
  let i = at + 1;
  while (i < text.length && text[i] === " ") i++;
  return i;
}

/**
 * s.toLowerCase(), kept the same length as s, so an index into it is an index into s. One character lower-cases longer:
 * İ (U+0130) becomes "i" and a combining dot; here it becomes only the "i", and everything else is as toLowerCase gives it.
 */
export function lowerOf(s: string): string {
  const lower = s.toLowerCase();
  if (lower.length === s.length) return lower;
  let out = "";
  let j = 0;
  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) === 0x130) {
      out += "i";
      j += 2;
    } else {
      out += lower[j]!;
      j += 1;
    }
  }
  return out;
}

/** Case, spacing and a trailing ellipsis folded away, for the equality tiers. */
function fold(s: string): string {
  return lowerOf(s).replace(/\s+/g, " ").trim().replace(/(…|\.\.\.)$/, "").trim();
}

/** Tier 7: the whole text is the query. */
function exactTier(query: string, text: string): FuzzyMatch | null {
  if (fold(text) !== fold(query)) return null;
  return { score: BAND.exact, ranges: [[0, text.length]] };
}

/** Tier 6: the last part of a menu label is the query. */
function lastPartTier(query: string, text: string): FuzzyMatch | null {
  const start = lastPartStart(text);
  if (fold(text.slice(start)) !== fold(query)) return null;
  return { score: BAND.lastPart + Math.max(0, 200 - text.length), ranges: [[start, text.length]] };
}

/** Tier 5: the query, unbroken, starts a word. Better when it starts the text or the last part, ends a word, and the text is shorter. */
function wordRunTier(q: string, lower: string, text: string): FuzzyMatch | null {
  let best: FuzzyMatch | null = null;
  const lastStart = lastPartStart(text);
  for (let i = lower.indexOf(q); i !== -1; i = lower.indexOf(q, i + 1)) {
    if (!isWordStart(text, i)) continue;
    const end = i + q.length;
    let score = BAND.wordRun + Math.max(0, 200 - text.length);
    if (i === 0) score += 300;
    else if (i === lastStart) score += 200;
    if (end === text.length || SEPARATORS.includes(text[end])) score += 100;
    if (best === null || score > best.score) best = { score, ranges: [[i, end]] };
  }
  return best;
}

/** Tier 4: each word of the query starts a word of the text, in the same order. Needs two or more words. */
function wordsTier(words: readonly string[], lower: string, text: string): FuzzyMatch | null {
  if (words.length < 2) return null;
  const ranges: [number, number][] = [];
  let pos = 0;
  for (const w of words) {
    let at = -1;
    for (let i = lower.indexOf(w, pos); i !== -1; i = lower.indexOf(w, i + 1)) {
      if (isWordStart(text, i)) {
        at = i;
        break;
      }
    }
    if (at === -1) return null;
    ranges.push([at, at + w.length]);
    pos = at + w.length;
  }
  const first = ranges[0][0];
  let score = BAND.words + Math.max(0, 200 - text.length);
  if (first === 0) score += 300;
  else if (first === lastPartStart(text)) score += 200;
  return { score, ranges };
}

/**
 * The query as initials: each of its characters starts a word, in order ("dl" → "Design Layers").
 * Words may be passed over ("sl" → "Sheet and Design Layers" is not this: only the words between
 * the first and the last matched may be skipped, and fewer skipped is better).
 */
function initialsTier(q: string, lower: string, text: string): FuzzyMatch | null {
  if (q.length < 2) return null;
  const starts: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (!SEPARATORS.includes(text[i]) && isWordStart(text, i)) starts.push(i);
  }
  let best: FuzzyMatch | null = null;
  for (let w = 0; w < starts.length; w++) {
    if (lower[starts[w]] !== q[0]) continue;
    const at: number[] = [starts[w]];
    let next = w + 1;
    for (let k = 1; k < q.length; k++) {
      while (next < starts.length && lower[starts[next]] !== q[k]) next++;
      if (next === starts.length) break;
      at.push(starts[next]);
      next++;
    }
    if (at.length < q.length) continue;
    const skipped = next - w - q.length;
    const score = BAND.initials + Math.max(0, 200 - text.length) - 40 * skipped + (w === 0 ? 100 : 0);
    if (best === null || score > best.score) best = { score, ranges: rangesOf(at) };
  }
  return best;
}

/** Tier 3: the query, unbroken, occurs inside a word (not at its start, which tier 5 takes). Three characters or more: two letters are inside too many words to mean anything. */
function insideTier(q: string, lower: string, text: string): FuzzyMatch | null {
  if (q.length < 3) return null;
  let best: FuzzyMatch | null = null;
  for (let i = lower.indexOf(q); i !== -1; i = lower.indexOf(q, i + 1)) {
    const end = i + q.length;
    let score = BAND.inside + Math.max(0, 200 - text.length);
    if (end === text.length || SEPARATORS.includes(text[end])) score += 100;
    if (best === null || score > best.score) best = { score, ranges: [[i, end]] };
  }
  return best;
}

/**
 * Tier 2: the query's characters in order, scattered. Accepted only when the first character
 * is at a word start, the matched span is at most 4 times the query's length, and (for three
 * or more characters) at least half of them sit at word starts or directly follow the
 * previous matched character. "Window › Unroll All Palettes" is refused for "wall": its span
 * is 19 characters for a 4-character query.
 */
function scatteredTier(q: string, lower: string, text: string): FuzzyMatch | null {
  let best: FuzzyMatch | null = null;
  let tried = 0;
  for (let start = 0; start < lower.length && tried < MAX_STARTS; start++) {
    if (lower[start] !== q[0] || !isWordStart(text, start)) continue;
    tried++;
    const m = alignScattered(q, lower, text, start);
    if (m && (best === null || m.score > best.score)) best = m;
  }
  return best;
}

/** Scores the scattered match that starts at `start` (each character takes the next occurrence). */
function alignScattered(q: string, lower: string, text: string, start: number): FuzzyMatch | null {
  const at: number[] = [start];
  let from = start + 1;
  for (let k = 1; k < q.length; k++) {
    const i = lower.indexOf(q[k], from);
    if (i === -1) return null;
    at.push(i);
    from = i + 1;
  }
  const span = at[at.length - 1] - at[0] + 1;
  if (span > 4 * q.length) return null;
  let hits = 0;
  for (let k = 0; k < at.length; k++) {
    if (isWordStart(text, at[k]) || (k > 0 && at[k] === at[k - 1] + 1)) hits++;
  }
  if (q.length >= 3 && hits * 2 < q.length) return null;
  const score =
    BAND.scattered +
    400 * (hits / q.length) +
    200 * (q.length / span) +
    (at[0] === 0 ? 100 : 0) +
    Math.max(0, 100 - text.length);
  return { score, ranges: rangesOf(at) };
}

/** Consecutive indexes merged into [start, end) ranges. */
function rangesOf(at: readonly number[]): [number, number][] {
  const out: [number, number][] = [];
  for (const i of at) {
    const last = out[out.length - 1];
    if (last && last[1] === i) last[1] = i + 1;
    else out.push([i, i + 1]);
  }
  return out;
}

/** The best match of `query` in `text`, or null when no tier matches. An empty query matches everything with score 0. */
export function fuzzyMatch(query: string, text: string): FuzzyMatch | null {
  const lowerQuery = lowerOf(query);
  const q = lowerQuery.replace(/\s+/g, "");
  if (q.length === 0) return { score: 0, ranges: [] };
  const words = lowerQuery.split(/\s+/).filter((w) => w.length > 0);
  // the same length as text: the tiers find the query in lower and test word starts and ranges in text at the same index
  const lower = lowerOf(text);
  let best: FuzzyMatch | null = null;
  const tiers = [
    exactTier(lowerQuery, text),
    lastPartTier(lowerQuery, text),
    wordRunTier(q, lower, text),
    wordsTier(words, lower, text),
    initialsTier(q, lower, text),
    insideTier(q, lower, text),
    scatteredTier(q, lower, text),
  ];
  for (const m of tiers) {
    if (m && (best === null || m.score > best.score)) best = m;
  }
  return best;
}

/** The score of the best match, or null: a shorthand for fuzzyMatch when only ranking matters. */
export function fuzzyScore(query: string, text: string): number | null {
  return fuzzyMatch(query, text)?.score ?? null;
}

/**
 * fuzzyMatch over a whole list at once: the best match of `query` in each text, in the texts' order (null where none).
 * Routed to search.wasm (op 1, one call for the list); fuzzyMatchEachTs is the TypeScript it falls back on.
 */
export function fuzzyMatchEach(query: string, texts: readonly string[]): (FuzzyMatch | null)[] {
  const out = wasm.call(1, [query, texts]);
  if (out === NO_WASM) return fuzzyMatchEachTs(query, texts);
  return decodeEach(out as ArrayLike<number>, texts.length);
}

/** fuzzyMatchEach's TypeScript body (the one that runs without search.wasm). */
export function fuzzyMatchEachTs(query: string, texts: readonly string[]): (FuzzyMatch | null)[] {
  return texts.map((text) => fuzzyMatch(query, text));
}

// the module's answer: per text, -1 for no match, else its range count, its score, then each range's start and end
function decodeEach(nums: ArrayLike<number>, n: number): (FuzzyMatch | null)[] {
  const out: (FuzzyMatch | null)[] = [];
  let at = 0;
  for (let k = 0; k < n; k++) {
    const count = nums[at++]!;
    if (count < 0) {
      out.push(null);
      continue;
    }
    const score = nums[at++]!;
    const ranges: [number, number][] = [];
    for (let r = 0; r < count; r++) {
      ranges.push([nums[at++]!, nums[at++]!]);
    }
    out.push({ score, ranges });
  }
  return out;
}
