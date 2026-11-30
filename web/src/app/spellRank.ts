// Check Spelling's suggestions, nearest to the word first (nspell lists Kitten before Kitchen for Kitchn).

/** Edit distance between two words (insert, delete, change, or swap two neighbours). */
export function editDistance(a: string, b: string): number {
  const x = a.toLowerCase();
  const y = b.toLowerCase();
  const d: number[][] = Array.from({ length: x.length + 1 }, (_, i) => Array.from({ length: y.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= x.length; i++) {
    for (let j = 1; j <= y.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && x[i - 1] === y[j - 2] && x[i - 2] === y[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[x.length][y.length];
}

/** The suggestions with the nearest to `word` first; those as near keep the dictionary's order. */
export function closestFirst(word: string, suggestions: readonly string[]): string[] {
  return suggestions.map((w, i) => ({ w, i, d: editDistance(word, w) })).sort((a, b) => a.d - b.d || a.i - b.i).map((x) => x.w);
}
