// WGSL pointers, written the way Chromium before 123 (Edge 113) takes them. Newer browsers index a pointer
// straight (p[i], p.x: "pointer composite access"); older ones refuse it ("cannot index type ptr<storage, …>")
// and need the dereference written out ((*p)[i], (*p).x). three-gpu-pathtracer 0.0.28 writes the straight form in its
// wavefront kernels (let pixelQueue = &…; pixelQueue[ 0u ] = 0u). fixPointerIndexing rewrites the source of its
// modules to the form every browser takes. It touches only indexing and member access through a name that is a
// pointer in the same WGSL function (a `let x = &…` or a parameter typed ptr<…>), so the same name used as a value
// in another function is left alone.

/** The names a file declares as pointers: `let name = &…` and parameters `name: ptr<…>`. */
export function pointerNames(code: string): string[] {
  const names = new Set<string>();
  for (const m of code.matchAll(/\blet\s+([A-Za-z_]\w*)\s*=\s*&/g)) names.add(m[1]!);
  for (const m of code.matchAll(/([A-Za-z_]\w*)\s*:\s*ptr\s*</g)) names.add(m[1]!);
  return [...names];
}

/** Each use of `name` that indexes it or reads a member straight: `name[`, `name.field`, not yet dereferenced. */
function bareUse(name: string): RegExp {
  return new RegExp(`(?<![\\w.)*])${name}(?=\\s*\\[|\\s*\\.[A-Za-z_])`, "g");
}

/**
 * The text cut at each WGSL function's start, so a name that is a pointer in one function and a value in another is
 * judged in each: the pieces are the text before the first function and each function up to the next.
 */
function functionPieces(code: string): string[] {
  const starts = [...code.matchAll(/\bfn\s+[A-Za-z_]\w*\s*\(/g)].map((m) => m.index!);
  const cuts = [0, ...starts.filter((i) => i > 0), code.length];
  const pieces: string[] = [];
  for (let k = 0; k + 1 < cuts.length; k++) pieces.push(code.slice(cuts[k], cuts[k + 1]));
  return pieces;
}

/** The source with every straight index or member access through a pointer written as (*name)[…] or (*name).field. */
export function fixPointerIndexing(code: string): string {
  return functionPieces(code)
    .map((piece) => {
      let out = piece;
      for (const name of pointerNames(piece)) out = out.replace(bareUse(name), `(*${name})`);
      return out;
    })
    .join("");
}

/** The straight pointer uses left in a file: none once fixPointerIndexing has run. */
export function bareIndexes(code: string): string[] {
  const found: string[] = [];
  for (const piece of functionPieces(code)) {
    for (const name of pointerNames(piece)) {
      for (const m of piece.matchAll(bareUse(name))) found.push(`${name}@${m.index}`);
    }
  }
  return found;
}
