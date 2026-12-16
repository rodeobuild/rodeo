// A model with its parts given as one array a face, in the flat form: a check hands it to the TypeScript, which takes
// MeshPart flat, where a module still takes the drafted parts (sh3d's op 2 input). A part that already has `starts`
// is kept as it is. Every crate answers flat now, so no wasm slot flattens its answers any more.
import { flatPart } from "./flatFaces.ts";
import type { MeshPartDraft } from "./mesh.ts";

type Loose = Record<string, unknown>;

function isPlain(m: unknown): m is object {
  if (m === null || typeof m !== "object") return false;
  const proto = Object.getPrototypeOf(m);
  return proto === Object.prototype || proto === null;
}

function flatAny(p: unknown): unknown {
  if (p === null || typeof p !== "object") return p;
  const o = p as Loose;
  // only a draft: its faces are an array of face arrays (a module's own flat faces, a Float64Array, are left to its reader)
  return Array.isArray(o.faces) && !("starts" in o) ? flatPart(o as unknown as MeshPartDraft) : p;
}

function flatNode(n: Loose): Loose {
  const out: Loose = { ...n };
  if (Array.isArray(n.parts)) out.parts = n.parts.map(flatAny);
  if (Array.isArray(n.groups)) out.groups = n.groups.map((g) => flatNode(g as Loose));
  return out;
}

/** The model with every part (its own, and those of its tree's top and symbols) in the flat form. */
export function flatWasmModel<M extends object>(m: M): M {
  if (!isPlain(m)) return m;
  const top = m as Loose;
  // an answer that wraps its model as { file, … } (alembic, obj) or { mesh, … } (cityjson's op 1): the model inside is
  // flattened, its keys where they were
  for (const key of ["file", "mesh"] as const) {
    const wrapped = top[key];
    if (isPlain(wrapped)) {
      const inner = flatWasmModel(wrapped);
      if (inner !== wrapped) return { ...top, [key]: inner } as M;
    }
  }
  if (!Array.isArray(top.parts) && (top.tree === null || typeof top.tree !== "object")) return m;
  const out: Loose = { ...top };
  if (Array.isArray(top.parts)) out.parts = top.parts.map(flatAny);
  if (top.tree !== null && typeof top.tree === "object") {
    const t = top.tree as Loose;
    const node = (n: unknown): unknown => (n !== null && typeof n === "object" ? flatNode(n as Loose) : n);
    out.tree = {
      ...t,
      top: node(t.top),
      ...(Array.isArray(t.symbols) ? { symbols: t.symbols.map((s) => ({ ...(s as Loose), content: node((s as Loose).content) })) } : {}),
    };
  }
  return out as M;
}
