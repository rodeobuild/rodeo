// Maya ASCII (.ma), the reading side (no DOM). parseMayaAscii splits the file into its statements (a statement
// ends at a `;` outside a string; a `//` line outside a statement is a comment, and the header lines are its
// first comments), reads the header (`//Maya ASCII 2024 scene`, `requires maya "2024"`, `fileInfo`,
// `currentUnit`) and runs the scene commands: createNode, setAttr, connectAttr, parent (for instances), select
// -ne (which makes its name the current node, so a setAttr with a leading dot is on it). Other commands are
// counted in `unread`. A setAttr's values are kept as the file gives them: numbers, yes and no as 1 and 0,
// and quoted or bare words, so polyFaces keywords and componentLists stay readable for maya.ts.
//
// The statement splitter and the command handling follow the approach of chadrik/maya-scenefile-parser (MIT,
// Copyright (c) 2016 Alon Gibli; the licence is in web/public/licences/maya-scenefile-parser.txt), whose
// ASCII parser reads createNode, setAttr, connectAttr and requires the same way.

import { addAttr, countUnread, createNodeAt, findNode, newScene, nodeNamed, shortName, type MayaScene, type MayaValue } from "./mayaScene.ts";

interface Token {
  text: string;
  quoted: boolean;
}

/** The statements of the file: each a list of its words, and the comment lines that came before them. */
function statementsOf(text: string): { words: Token[]; comments: string[] }[] {
  const out: { words: Token[]; comments: string[] }[] = [];
  let words: Token[] = [];
  let comments: string[] = [];
  let i = 0;
  const n = text.length;
  while (i < n) {
    const c = text[i];
    if (c === " " || c === "\t" || c === "\r" || c === "\n") {
      i++;
    } else if (c === "/" && text[i + 1] === "/") {
      const end = text.indexOf("\n", i);
      const line = text.slice(i + 2, end < 0 ? n : end).trim();
      if (words.length === 0) comments.push(line);
      i = end < 0 ? n : end + 1;
    } else if (c === ";") {
      if (words.length > 0) out.push({ words, comments });
      words = [];
      comments = [];
      i++;
    } else if (c === '"') {
      let s = "";
      i++;
      while (i < n && text[i] !== '"') {
        if (text[i] === "\\" && i + 1 < n) {
          const e = text[i + 1];
          s += e === "n" ? "\n" : e === "t" ? "\t" : e;
          i += 2;
        } else {
          s += text[i];
          i++;
        }
      }
      i++;
      words.push({ text: s, quoted: true });
    } else {
      const start = i;
      while (i < n && !" \t\r\n;\"".includes(text[i])) i++;
      words.push({ text: text.slice(start, i), quoted: false });
    }
  }
  if (words.length > 0) out.push({ words, comments });
  return out;
}

/**
 * The flags each command takes one argument for (the rest are switches). They differ by command: setAttr's -s is
 * a size, createNode's -s is a switch.
 */
const ONE_ARG_FLAGS: Record<string, Set<string>> = {
  setAttr: new Set(["-type", "-typ", "-s", "-size", "-k", "-keyable", "-ch", "-channelBox", "-cb", "-l", "-lock"]),
  createNode: new Set(["-n", "-name", "-p", "-parent"]),
  currentUnit: new Set(["-l", "-linear", "-a", "-angle", "-t", "-time"]),
  file: new Set(["-rdi", "-referenceDepthInfo", "-ns", "-namespace", "-dr", "-deferReference", "-rfn", "-referenceNode", "-op"]),
};

function isFlag(t: Token): boolean {
  return !t.quoted && /^-[A-Za-z]/.test(t.text);
}

function valueOf(t: Token): MayaValue {
  if (t.quoted) return t.text;
  if (t.text === "yes" || t.text === "on") return 1;
  if (t.text === "no" || t.text === "off") return 0;
  const v = Number(t.text);
  return t.text !== "" && Number.isFinite(v) ? v : t.text;
}

/** The flag arguments of a command: its flags with their values, and the positional words that are left. */
function splitArgs(words: Token[], command: string): { flags: Map<string, Token | true>; pos: Token[] } {
  const flags = new Map<string, Token | true>();
  const pos: Token[] = [];
  const takesArg = ONE_ARG_FLAGS[command] ?? new Set<string>();
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (isFlag(w)) {
      if (takesArg.has(w.text) && i + 1 < words.length) {
        flags.set(w.text, words[i + 1]);
        i++;
      } else {
        flags.set(w.text, true);
      }
    } else {
      pos.push(w);
    }
  }
  return { flags, pos };
}

const FLAG_NAMES: Record<string, string[]> = {
  linear: ["-l", "-linear"],
  angle: ["-a", "-angle"],
  time: ["-t", "-time"],
};

/** Parses a Maya ASCII file into its scene. It refuses a file with no Maya header and one with no statements. */
export function parseMayaAscii(text: string): MayaScene {
  const scene = newScene("ascii");
  const statements = statementsOf(text);
  let current: string | null = null;
  let headerDone = false;

  for (const st of statements) {
    if (!headerDone) {
      for (const line of st.comments) {
        const m = /^Maya ASCII (\d[\w.]*) scene/.exec(line);
        if (m && scene.version === null) scene.version = m[1];
      }
    }
    headerDone = true;
    const [cmdTok, ...rest] = st.words;
    const cmd = cmdTok.text;
    switch (cmd) {
      case "requires": {
        const parts = rest.map((t) => t.text);
        if (parts[0] === "maya") {
          if (parts[1] && scene.version === null) scene.version = parts[1];
        } else {
          scene.requires.push(parts.join(" "));
        }
        break;
      }
      case "fileInfo": {
        if (rest.length >= 2) scene.fileInfo.push([rest[0].text, rest[1].text]);
        break;
      }
      case "currentUnit": {
        const { flags } = splitArgs(rest, "currentUnit");
        for (const [key, names] of Object.entries(FLAG_NAMES)) {
          for (const name of names) {
            const v = flags.get(name);
            if (v && v !== true) {
              scene.units[key as "linear" | "angle" | "time"] = v.text;
              break;
            }
          }
        }
        break;
      }
      case "createNode": {
        const { flags, pos } = splitArgs(rest, "createNode");
        const type = pos[0]?.text ?? "unknown";
        const nameTok = flags.get("-n") ?? flags.get("-name");
        const parentTok = flags.get("-p") ?? flags.get("-parent");
        const name = nameTok && nameTok !== true ? nameTok.text : type;
        const node = createNodeAt(scene, name, type, parentTok && parentTok !== true ? parentTok.text : null);
        current = node.path;
        break;
      }
      case "setAttr": {
        // The plug is the first positional word; the rest are its values, after any flags.
        const { pos } = splitArgs(rest, "setAttr");
        if (pos.length === 0) break;
        const plug = pos[0].text;
        const values = pos.slice(1).map(valueOf);
        let node: string | null = null;
        let attr = plug;
        if (plug.startsWith(".")) {
          node = current;
          attr = plug.slice(1);
        } else {
          const dot = plug.indexOf(".");
          node = dot < 0 ? plug : plug.slice(0, dot);
          attr = dot < 0 ? "" : plug.slice(dot + 1);
        }
        if (node === null || attr === "") break;
        // A polyFaces or componentList value may come after a -type flag that ends the flag list; positional
        // words are all values, so nothing is lost by taking them in order.
        addAttr(nodeNamed(scene, node), attr, values);
        break;
      }
      case "connectAttr": {
        const { pos } = splitArgs(rest, "connectAttr");
        if (pos.length >= 2) scene.connections.push({ src: pos[0].text, dst: pos[1].text });
        break;
      }
      case "parent": {
        const { flags, pos } = splitArgs(rest, "parent");
        if (flags.has("-add") && pos.length >= 2 && flags.has("-s")) {
          // `parent -add -s <shape> <transform>`: the shape is also placed under the transform (an instance).
          const shape = nodeNamed(scene, pos[0].text);
          const under = findNode(scene, pos[pos.length - 1].text)?.path ?? shortName(pos[pos.length - 1].text);
          if (!shape.parents.includes(under)) shape.parents.push(under);
        } else if (!flags.has("-add") && pos.length >= 2 && !flags.has("-s")) {
          const child = nodeNamed(scene, pos[0].text);
          const parent = findNode(scene, pos[pos.length - 1].text)?.path ?? shortName(pos[pos.length - 1].text);
          child.parents = [parent];
        } else {
          countUnread(scene, "parent (not an instance or a move)");
        }
        break;
      }
      case "select": {
        const { flags, pos } = splitArgs(rest, "select");
        if ((flags.has("-ne") || flags.has("-noExpand")) && pos.length > 0) {
          current = nodeNamed(scene, pos[0].text).path;
        }
        break;
      }
      case "file": {
        const { pos } = splitArgs(rest, "file");
        if (pos.length > 0) scene.references.push(pos[pos.length - 1].text);
        break;
      }
      default:
        countUnread(scene, cmd);
    }
  }
  if (scene.version === null && !statements.some((s) => s.words.length > 0)) {
    throw new Error("this Maya ASCII file has no commands");
  }
  return scene;
}
