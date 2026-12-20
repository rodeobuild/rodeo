// The XML form of a Grasshopper archive (.ghx) read into the archive tree of archive.ts.
// A small XML reader is included so the library runs in the browser and in Node alike: it handles
// elements, attributes, text, CDATA, comments, the prolog and the five predefined entities plus
// numeric character references. It does not handle DTDs or namespaces, which .ghx files do not use.

import { COMPOSITE_FIELDS, GhFormatError, TYPE_NAMES, type GhChunk, type GhItem, type GhItemValue } from "./archive.ts";

interface XmlNode {
  name: string;
  /** where its start tag begins in the source */
  pos: number;
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

function lineOf(src: string, at: number): number {
  let line = 1;
  for (let i = 0; i < at && i < src.length; i++) if (src.charCodeAt(i) === 10) line++;
  return line;
}

function decodeEntities(src: string, s: string, base: number): string {
  if (s.indexOf("&") < 0) return s;
  return s.replace(/&([^;&\s]*);/g, (_whole: string, body: string) => {
    if (body[0] === "#") {
      const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) throw new GhFormatError(`the .ghx has a bad character reference at line ${lineOf(src, base)}`);
      return String.fromCodePoint(code);
    }
    if (Object.hasOwn(ENTITIES, body)) return ENTITIES[body];
    throw new GhFormatError(`the .ghx has an unknown entity &${body}; at line ${lineOf(src, base)}`);
  });
}

/** Parse XML text into one element tree. Throws a GhFormatError with the line of the first fault. */
function parseXml(src: string): XmlNode {
  let p = 0;
  const fail = (msg: string, at = p): never => {
    throw new GhFormatError(`the .ghx is not well-formed XML at line ${lineOf(src, at)}: ${msg}`);
  };
  if (src.charCodeAt(0) === 0xfeff) p = 1;
  const stack: XmlNode[] = [];
  let root: XmlNode | null = null;
  const top = (): XmlNode | undefined => stack[stack.length - 1];
  while (p < src.length) {
    const lt = src.indexOf("<", p);
    const textEnd = lt < 0 ? src.length : lt;
    if (textEnd > p) {
      const raw = src.slice(p, textEnd);
      if (stack.length && raw.length) top()!.text += decodeEntities(src, raw, p);
      else if (!stack.length && raw.trim() !== "") fail("text outside the root element", p);
    }
    if (lt < 0) break;
    p = lt;
    if (src.startsWith("<!--", p)) {
      const end = src.indexOf("-->", p + 4);
      if (end < 0) fail("unterminated comment", p);
      p = end + 3;
    } else if (src.startsWith("<![CDATA[", p)) {
      const end = src.indexOf("]]>", p + 9);
      if (end < 0 || !stack.length) fail("bad CDATA section", p);
      top()!.text += src.slice(p + 9, end);
      p = end + 3;
    } else if (src.startsWith("<?", p)) {
      const end = src.indexOf("?>", p + 2);
      if (end < 0) fail("unterminated processing instruction", p);
      p = end + 2;
    } else if (src.startsWith("<!", p)) {
      const end = src.indexOf(">", p + 2);
      if (end < 0) fail("unterminated declaration", p);
      p = end + 1;
    } else if (src[p + 1] === "/") {
      const m = /^<\/([^\s>]+)\s*>/.exec(src.slice(p, p + 512));
      const node = top();
      if (!m) fail("bad end tag", p);
      if (!node) fail(`end tag </${m![1]}> with no open element`, p);
      if (node!.name !== m![1]) fail(`end tag </${m![1]}> closes <${node!.name}>`, p);
      stack.pop();
      p += m![0].length;
      if (!stack.length) root = node!;
    } else {
      const m = /^<([A-Za-z_][\w.\-:]*)((?:\s+[A-Za-z_][\w.\-:]*\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/.exec(src.slice(p, p + 65536));
      if (!m) fail("bad start tag", p);
      if (root) fail("a second root element", p);
      const attrs: Record<string, string> = {};
      const re = /([A-Za-z_][\w.\-:]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
      let a: RegExpExecArray | null;
      while ((a = re.exec(m![2]))) attrs[a[1]] = decodeEntities(src, a[2] ?? a[3] ?? "", p);
      const node: XmlNode = { name: m![1], pos: p, attrs, children: [], text: "" };
      const parent = top();
      if (parent) parent.children.push(node);
      if (m![3] === "/") {
        if (!parent) root = node;
      } else stack.push(node);
      p += m![0].length;
    }
  }
  if (stack.length) fail(`element <${stack[stack.length - 1].name}> is never closed`, src.length);
  if (!root) fail("there is no root element", src.length);
  return root!;
}

function num(text: string, what: string, integer: boolean, at: number, src: string): number {
  const t = text.trim();
  const n = Number(t);
  if (t === "" || (Number.isNaN(n) && t !== "NaN") || (integer && !/^[+-]?\d+$/.test(t))) {
    throw new GhFormatError(`the .ghx has a bad ${what} "${t}" at line ${lineOf(src, at)}`);
  }
  return n;
}

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

/** Bytes of base64 text (white space ignored). */
export function base64Bytes(text: string): Uint8Array {
  const clean = text.replace(/\s+/g, "").replace(/=+$/, "");
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let acc = 0;
  let bits = 0;
  let n = 0;
  for (let i = 0; i < clean.length; i++) {
    const v = BASE64.indexOf(clean[i]);
    if (v < 0) throw new GhFormatError(`the .ghx holds a byte stream that is not base64 at character ${i}`);
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[n++] = (acc >> bits) & 0xff;
    }
  }
  return out.subarray(0, n);
}

function valueOf(code: number, el: XmlNode, src: string): GhItemValue {
  const at = el.pos;
  const t = el.text;
  const trimmed = t.trim();
  switch (code) {
    case 1:
      if (trimmed === "true" || trimmed === "True") return true;
      if (trimmed === "false" || trimmed === "False") return false;
      throw new GhFormatError(`the .ghx has a bad bool "${trimmed}" at line ${lineOf(src, at)}`);
    case 2:
    case 3:
      return num(t, "int", true, at, src);
    case 4:
    case 7:
    case 8:
      if (!/^[+-]?\d+(\.\d+)?$/.test(trimmed)) throw new GhFormatError(`the .ghx has a bad number "${trimmed}" at line ${lineOf(src, at)}`);
      return trimmed;
    case 5:
      return Math.fround(num(t, "single", false, at, src));
    case 6:
      return num(t, "double", false, at, src);
    case 9:
      return trimmed.toLowerCase();
    case 10:
      return t;
    case 20:
    case 37: {
      const tag = code === 20 ? "stream" : "bitmap";
      const body = el.children.find((c) => c.name === tag);
      if (!body) throw new GhFormatError(`the .ghx ${el.name} item has no <${tag}> at line ${lineOf(src, at)}`);
      return base64Bytes(body.text);
    }
    case 36: {
      const argb = el.children.find((c) => c.name === "ARGB");
      if (!argb) throw new GhFormatError(`the .ghx colour item has no <ARGB> at line ${lineOf(src, at)}`);
      const parts = argb.text.trim().split(";");
      if (parts.length !== 4) throw new GhFormatError(`the .ghx colour "${argb.text.trim()}" is not A;R;G;B at line ${lineOf(src, at)}`);
      const [A, R, G, B] = parts.map((x) => num(x, "colour part", true, at, src));
      return { A, R, G, B };
    }
    default: {
      const fields = COMPOSITE_FIELDS[code];
      if (!fields) throw new GhFormatError(`the .ghx holds an item of unknown type code ${code} at line ${lineOf(src, at)}`);
      const single = code === 31 || code === 33 || code === 35;
      const integer = code === 30 || code === 32 || code === 34 || code === 80;
      const out: Record<string, number> = {};
      for (const f of fields) {
        const c = el.children.find((k) => k.name === f);
        if (!c) throw new GhFormatError(`the .ghx ${TYPE_NAMES[code]} item has no <${f}> at line ${lineOf(src, at)}`);
        const n = num(c.text, `${TYPE_NAMES[code]} ${f}`, integer, at, src);
        out[f] = single ? Math.fround(n) : n;
      }
      return out;
    }
  }
}

function attrIndex(el: XmlNode, src: string): number | null {
  const at = el.pos;
  if (el.attrs.index === undefined) return null;
  const n = num(el.attrs.index, "index", true, at, src);
  return n === -1 ? null : n;
}

function chunkOf(el: XmlNode, src: string): GhChunk {
  const at = el.pos;
  const name = el.attrs.name;
  if (name === undefined) throw new GhFormatError(`the .ghx chunk at line ${lineOf(src, at)} has no name`);
  const items: GhItem[] = [];
  const chunks: GhChunk[] = [];
  for (const sec of el.children) {
    if (sec.name === "items") {
      for (const it of sec.children) {
        if (it.name !== "item") continue;
        const iname = it.attrs.name;
        const code = Number(it.attrs.type_code);
        if (iname === undefined || !Number.isInteger(code)) throw new GhFormatError(`the .ghx item at line ${lineOf(src, at)} has no name or type_code`);
        items.push({ name: iname, index: attrIndex(it, src), code, value: valueOf(code, it, src) });
      }
    } else if (sec.name === "chunks") {
      for (const c of sec.children) if (c.name === "chunk") chunks.push(chunkOf(c, src));
    }
  }
  return { name, index: attrIndex(el, src), items, chunks };
}

/** The .ghx text as an archive tree. Throws a GhFormatError if the XML or an item is faulty. */
export function parseGhx(text: string): GhChunk {
  const root = parseXml(text);
  if (root.name !== "Archive") throw new GhFormatError(`the .ghx root element is <${root.name}>, not <Archive>`);
  return chunkOf(root, text);
}
