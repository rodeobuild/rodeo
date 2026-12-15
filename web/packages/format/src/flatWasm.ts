// A model a Rust reader returns. The module still builds its parts with `faces` (one array a face), so the TypeScript
// side gives each part the flat form. A part that already has `starts` is kept as it is.
import { flatPart } from "./flatFaces.ts";
import type { MeshPartDraft } from "./mesh.ts";

type Loose = Record<string, unknown>;

function flatAny(p: unknown): unknown {
  if (p === null || typeof p !== "object") return p;
  const o = p as Loose;
  return "faces" in o && !("starts" in o) ? flatPart(o as unknown as MeshPartDraft) : p;
}

function flatNode(n: Loose): Loose {
  const out: Loose = { ...n };
  if (Array.isArray(n.parts)) out.parts = n.parts.map(flatAny);
  if (Array.isArray(n.groups)) out.groups = n.groups.map((g) => flatNode(g as Loose));
  return out;
}

/** The model with every part (its own, and those of its tree's top and symbols) in the flat form. */
export function flatWasmModel<M extends object>(m: M): M {
  const top = m as Loose;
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
