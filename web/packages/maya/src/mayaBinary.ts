// Maya binary (.mb), the reading side (no DOM). A Maya binary file is an IFF-style chunk tree: a FOR4 group (32-bit
// sizes, Maya before 2014) or a FOR8 group (64-bit sizes, Maya 2014 on) whose form is `Maya`. Each child is a
// chunk (a tag, a size, its data padded to 4 bytes, or to 8 in FOR8) or a group whose size counts its form word.
// The header group `HEAD` holds the version (VERS), the units (LUNI, TUNI, AUNI) and the fileInfo pairs (FINF).
// A group whose form is a Maya node type id (XFRM, DMSH, PCUB, ...) is a node: its CREA chunk gives its name and
// parent, and its attribute chunks (DBLE, DBL3, DBL2, FLT2, FLT3, STR, CMPD) give its attributes, each as a name,
// a flag byte and the values. A `CONN` group holds connection chunks (CWFL: a flag byte, then the source and the
// destination plugs), and an `SLCT` group sets the attributes of a node that already exists (a default node).
//
// The file layout is the one chadrik/maya-scenefile-parser (MIT, Copyright (c) 2016 Alon Gibli) reads, which
// names FOR4 and FOR8 as its 32-bit and 64-bit formats and whose node type table is in mayaTypeIds.ts; the chunk
// tags for the header are those mayatools (BSD-3-Clause) names in its binary module. Mesh vertex data (a MESH
// chunk) is not decoded: a mesh with no history and no stored data is counted, as maya.ts says.

import { MAYA_TYPE_IDS } from "./mayaTypeIds.ts";
import { addAttr, countUnread, createNodeAt, newScene, nodeNamed, type MayaNode, type MayaScene, type MayaValue } from "./mayaScene.ts";

const GROUPS = new Set(["FOR4", "FOR8", "LIS4", "LIS8"]);
const SPECIAL_FORMS = new Set(["Maya", "HEAD", "CONN", "CONS", "SLCT", "FREF", "FRDI"]);
const HEADER_TEXT = new Set(["VERS", "UVER", "MADE", "CHNG", "ICON", "INFO", "OBJN", "INCL", "LUNI", "TUNI", "AUNI"]);

class Reader {
  readonly view: DataView;
  readonly text: TextDecoder;
  readonly scene: MayaScene;
  readonly wide: boolean;
  constructor(readonly bytes: Uint8Array, wide: boolean) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.text = new TextDecoder("utf-8");
    this.scene = newScene("binary");
    this.wide = wide;
  }

  tag(at: number): string {
    return String.fromCharCode(this.bytes[at], this.bytes[at + 1], this.bytes[at + 2], this.bytes[at + 3]);
  }

  /** A chunk's size, read at its place in the header (4 bytes after the tag, or 8 after a 4-byte pad in FOR8). */
  size(at: number): number {
    if (this.wide) {
      const hi = this.view.getUint32(at + 8, false);
      const lo = this.view.getUint32(at + 12, false);
      if (hi !== 0) throw new Error("a Maya binary chunk is larger than 4 GB, which this reader does not read");
      return lo;
    }
    return this.view.getUint32(at + 4, false);
  }

  headerLength(): number {
    return this.wide ? 16 : 8;
  }

  align(n: number): number {
    const a = this.wide ? 8 : 4;
    return Math.ceil(n / a) * a;
  }

  /** A NUL-terminated string from `at` (not past `end`), and the offset after its NUL. */
  cstring(at: number, end: number): { text: string; next: number } {
    let e = at;
    while (e < end && this.bytes[e] !== 0) e++;
    return { text: this.text.decode(this.bytes.subarray(at, e)), next: Math.min(e + 1, end) };
  }

  /** Walks the children between `start` and `end`: groups by their form, chunks by their tag. */
  children(start: number, end: number, handle: (tag: string, data0: number, size: number, group: boolean) => void): void {
    let pos = start;
    while (pos + this.headerLength() <= end) {
      const tag = this.tag(pos);
      const size = this.size(pos);
      const data0 = pos + this.headerLength();
      if (data0 + size > end) throw new Error(`the Maya binary chunk ${tag} at ${pos} runs past its group`);
      handle(tag, data0, size, GROUPS.has(tag));
      const next = data0 + this.align(size);
      if (next <= pos) throw new Error("the Maya binary chunk tree does not advance");
      pos = next;
    }
  }

  /** A top-level group: its form, and the handler for its children (group handling by form). */
  group(data0: number, size: number): void {
    const form = this.tag(data0);
    const start = data0 + 4;
    const end = data0 + size;
    if (form === "Maya") {
      this.children(start, end, (tag, d0, sz, isGroup) => this.topChild(tag, d0, sz, isGroup));
    } else if (form === "HEAD") {
      this.children(start, end, (tag, d0, sz) => this.headerChunk(tag, d0, sz));
    } else if (form === "CONN") {
      this.children(start, end, (tag, d0, sz) => this.connection(tag, d0, sz));
    } else if (form === "SLCT") {
      this.selectGroup(start, end);
    } else if (form === "FREF") {
      this.children(start, end, (tag, d0, sz) => {
        if (tag === "FREF" || tag === "FRDI") this.scene.references.push(this.cstring(d0, d0 + sz).text);
      });
    } else {
      this.nodeGroup(form, start, end);
    }
  }

  topChild(tag: string, data0: number, size: number, isGroup: boolean): void {
    if (isGroup) {
      if (tag === "FOR4" || tag === "FOR8") this.group(data0, size);
      else this.children(data0 + 4, data0 + size, (t, d0, sz, g) => this.topChild(t, d0, sz, g)); // a LIS group
      return;
    }
    countUnread(this.scene, `top-level ${tag} chunk`);
  }

  headerChunk(tag: string, data0: number, size: number): void {
    const s = this.scene;
    if (tag === "VERS") {
      const v = this.cstring(data0, data0 + size).text;
      if (s.version === null) s.version = v;
    } else if (tag === "LUNI" || tag === "TUNI" || tag === "AUNI") {
      const v = this.cstring(data0, data0 + size).text;
      const key = tag === "LUNI" ? "linear" : tag === "TUNI" ? "time" : "angle";
      if (s.units[key] === null) s.units[key] = v;
    } else if (tag === "FINF") {
      const k = this.cstring(data0, data0 + size);
      const v = this.cstring(k.next, data0 + size);
      s.fileInfo.push([k.text, v.text]);
    } else if (tag === "PLUG") {
      const p = this.cstring(data0, data0 + size);
      const v = this.cstring(p.next, data0 + size);
      s.requires.push(`${p.text} ${v.text}`);
    } else if (!HEADER_TEXT.has(tag)) {
      countUnread(s, `header ${tag} chunk`);
    }
  }

  /** A CONN group's CWFL chunk: a flag byte, the source plug and the destination plug. */
  connection(tag: string, data0: number, size: number): void {
    const end = data0 + size;
    const src = this.cstring(data0 + 1, end);
    const dst = this.cstring(src.next, end);
    if (!src.text || !dst.text) {
      countUnread(this.scene, `connection ${tag} chunk`);
      return;
    }
    this.scene.connections.push({ src: src.text, dst: dst.text });
  }

  /** An SLCT group: its SLCT chunk names the node, and the attributes after it set that node. */
  selectGroup(start: number, end: number): void {
    const cur: { node: MayaNode | null } = { node: null };
    this.children(start, end, (tag, d0, sz) => {
      if (tag === "SLCT") {
        const name = this.text.decode(this.bytes.subarray(d0, d0 + sz)).replace(/\0+$/, "");
        cur.node = nodeNamed(this.scene, name);
      } else if (cur.node && tag !== "FLGS") {
        this.attribute(cur.node, tag, d0, sz);
      }
    });
  }

  /** A node group: CREA names it, its attribute chunks set its attributes. */
  nodeGroup(form: string, start: number, end: number): void {
    const type = MAYA_TYPE_IDS.get(form) ?? (SPECIAL_FORMS.has(form) ? form : `unknown:${form}`);
    const cur: { node: MayaNode | null } = { node: null };
    this.children(start, end, (tag, d0, sz, isGroup) => {
      if (isGroup) {
        countUnread(this.scene, `group inside a ${type} node`);
        return;
      }
      if (tag === "CREA") {
        // A flag byte, the node's name, and its parent's name when it has one.
        const name = this.cstring(d0 + 1, d0 + sz);
        const parent = this.cstring(name.next, d0 + sz).text;
        if (!name.text) return;
        cur.node = createNodeAt(this.scene, name.text, type, parent || null);
        return;
      }
      if (tag === "SLCT" || tag === "ATTR" || tag === "FLGS") return;
      if (cur.node) this.attribute(cur.node, tag, d0, sz);
      else countUnread(this.scene, `${tag} chunk before a ${type} node's name`);
    });
  }

  /** One attribute chunk: its name, a flag byte, then values of the chunk's type. */
  attribute(node: MayaNode, tag: string, d0: number, sz: number): void {
    const end = d0 + sz;
    const name = this.cstring(d0, end);
    if (!name.text) return;
    const valuesAt = name.next + 1; // the flag byte follows the name
    const len = Math.max(0, end - valuesAt);
    const v = this.view;
    const values: MayaValue[] = [];
    switch (tag) {
      case "DBLE":
      case "DBL2":
      case "DBL3":
      case "CMPD": {
        for (let o = valuesAt; o + 8 <= end; o += 8) values.push(v.getFloat64(o, false));
        break;
      }
      case "FLT2":
      case "FLT3": {
        for (let o = valuesAt; o + 4 <= valuesAt + len; o += 4) values.push(v.getFloat32(o, false));
        break;
      }
      case "STR ": {
        values.push(this.cstring(valuesAt, end).text);
        break;
      }
      default:
        countUnread(this.scene, `attribute chunk ${tag}`);
        return;
    }
    addAttr(node, name.text, values);
  }
}

/** Whether the bytes begin a Maya binary file (a FOR4 or FOR8 group). */
export function isMayaBinary(bytes: Uint8Array): boolean {
  const head = String.fromCharCode(bytes[0] ?? 0, bytes[1] ?? 0, bytes[2] ?? 0, bytes[3] ?? 0);
  return head === "FOR4" || head === "FOR8";
}

/** Reads a Maya binary file into its scene. Refuses bytes that are not a Maya group, and a group that runs past the file. */
export function parseMayaBinary(bytes: Uint8Array): MayaScene {
  if (!isMayaBinary(bytes)) throw new Error("this is not a Maya binary file: it does not begin with a FOR4 or FOR8 group");
  const wide = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) === "FOR8";
  const r = new Reader(bytes, wide);
  const size = r.size(0);
  if ((wide ? 16 : 8) + size > bytes.length) throw new Error("the Maya binary file is cut short: its top group runs past the end");
  const head = wide ? 16 : 8;
  if (r.tag(head) !== "Maya") throw new Error("this FOR group is not a Maya scene (its form is not Maya)");
  r.group(head, size);
  if (r.scene.version === null && r.scene.nodes.size === 0) throw new Error("the Maya binary file has no header and no nodes");
  return r.scene;
}
