// STL, the triangle file of 3D printing and of most CAD and scanning tools, the reading side (no DOM): binary or
// ASCII, its triangles in parts (a part per ASCII solid, the binary file's facets in parts by colour), with the
// VisCAM, SolidView and Materialise colours. STL keeps no units and no up axis, so the file has no frame.

import { decodeLatin1, type MeshModel, type MeshPartDraft, flatPart } from "@rodeo.build/format";

/**
 * An STL file, binary or ASCII: its triangles (an ASCII loop of more corners as one face), a part
 * per ASCII solid, the binary file's facets in parts by colour. STL has no units; a binary facet's
 * attribute with bit 15 set is its colour (VisCAM and SolidView, five bits each of red, green and
 * blue), and a binary header that starts "COLOR=" gives the colour of the rest (Materialise, four
 * bytes of red, green, blue and alpha). Corners that are not numbers are left out and counted as NaN
 * facets, corners that meet as degenerate facets. A stored normal against the winding is counted in
 * `warnings`; the winding is kept, as the corners give it.
 */
export function parseStl(bytes: Uint8Array, name: string): MeshModel {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const count = bytes.length >= 84 ? dv.getUint32(80, true) : -1;
  const head = decodeLatin1(bytes.subarray(0, Math.min(bytes.length, 512)));
  const ascii = /^\s*solid\b/i.test(head) && /\bfacet\b|\bendsolid\b/i.test(decodeLatin1(bytes.subarray(0, Math.min(bytes.length, 4096))));
  // binary when the count fits the length (some binary writers begin their header "solid" too)
  const binary = count >= 0 && 84 + 50 * count === bytes.length ? true : ascii ? false : count >= 0 && 84 + 50 * count <= bytes.length;
  const skipped: Record<string, number> = {};
  const warnings: string[] = [];
  const skip = (kind: string): void => void (skipped[kind] = (skipped[kind] ?? 0) + 1);
  /** whether a facet's stored normal points against its corners' winding (a zero or NaN normal says nothing) */
  const against = (normal: readonly number[], f: readonly number[]): boolean => {
    const len = Math.hypot(normal[0], normal[1], normal[2]);
    if (!(len > 1e-6) || !Number.isFinite(len)) return false;
    const ux = f[3] - f[0];
    const uy = f[4] - f[1];
    const uz = f[5] - f[2];
    const vx = f[6] - f[0];
    const vy = f[7] - f[1];
    const vz = f[8] - f[2];
    const dot = normal[0] * (uy * vz - uz * vy) + normal[1] * (uz * vx - ux * vz) + normal[2] * (ux * vy - uy * vx);
    return dot < 0;
  };
  let reversed = 0;

  if (binary) {
    // Materialise's header colour, when the header starts with it: four bytes after "COLOR="
    const headerColour = head.startsWith("COLOR=") && bytes.length >= 10 ? { r: bytes[6] / 255, g: bytes[7] / 255, b: bytes[8] / 255 } : undefined;
    const byColour = new Map<string, MeshPartDraft>();
    for (let f = 0, at = 84; f < count; f++, at += 50) {
      const face = new Array<number>(9);
      for (let k = 0; k < 9; k++) face[k] = dv.getFloat32(at + 12 + 4 * k, true);
      if (!face.every(Number.isFinite)) {
        skip("NaN facet");
        continue;
      }
      if (!apart(face)) {
        skip("degenerate facet");
        continue;
      }
      if (against([dv.getFloat32(at, true), dv.getFloat32(at + 4, true), dv.getFloat32(at + 8, true)], face)) reversed++;
      // the attribute bytes: bit 15 set makes a VisCAM or SolidView colour of the next fifteen bits
      const attribute = dv.getUint16(at + 48, true);
      const colour = attribute & 0x8000 ? { r: (attribute & 31) / 31, g: ((attribute >> 5) & 31) / 31, b: ((attribute >> 10) & 31) / 31 } : headerColour;
      const key = colour ? `${Math.round(colour.r * 255)},${Math.round(colour.g * 255)},${Math.round(colour.b * 255)}` : "";
      let part = byColour.get(key);
      if (!part) {
        part = { name, faces: [], ...(colour ? { color: colour } : {}) };
        byColour.set(key, part);
      }
      part.faces.push(face);
    }
    if (reversed) warnings.push(`${reversed.toLocaleString("en")} ${reversed === 1 ? "facet has" : "facets have"} a stored normal against its winding; the winding is kept`);
    const parts = [...byColour.values()].filter((p) => p.faces.length > 0);
    if (parts.length > 1) parts.forEach((p, i) => (p.name = `${name} ${i + 1}`));
    return { parts: parts.map(flatPart), skipped, ...(warnings.length ? { warnings } : {}) };
  }
  if (!ascii) throw new Error("it isn't an STL file");
  const parts: MeshPartDraft[] = [];
  let part: MeshPartDraft | null = null;
  let loop: number[] | null = null;
  let normal: number[] = [0, 0, 0];
  for (const raw of new TextDecoder().decode(bytes).split(/\r?\n|\r/)) {
    const line = raw.trim();
    const word = line.slice(0, line.search(/\s|$/)).toLowerCase();
    if (word === "solid") {
      part = { name: line.slice(5).trim() || name, faces: [] };
      parts.push(part);
    } else if (word === "facet") {
      const n = line.slice(5).trim().split(/\s+/).slice(1).map(Number);
      normal = n.length >= 3 ? n.slice(0, 3) : [0, 0, 0];
    } else if (word === "outer") loop = [];
    else if (word === "vertex" && loop) {
      const v = line.slice(6).trim().split(/\s+/).map(Number);
      if (v.length >= 3) loop.push(v[0], v[1], v[2]);
    } else if (word === "endloop" && loop) {
      if (!part) {
        part = { name, faces: [] };
        parts.push(part);
      }
      if (loop.length < 9) skip("degenerate facet");
      else if (!loop.every(Number.isFinite)) skip("NaN facet");
      else if (!apart(loop)) skip("degenerate facet");
      else {
        if (against(normal, loop)) reversed++;
        part.faces.push(loop);
      }
      loop = null;
    } else if (word === "endsolid") part = null;
  }
  if (reversed) warnings.push(`${reversed.toLocaleString("en")} ${reversed === 1 ? "facet has" : "facets have"} a stored normal against its winding; the winding is kept`);
  return { parts: parts.filter((p) => p.faces.length > 0).map(flatPart), skipped, ...(warnings.length ? { warnings } : {}) };
}

/**
 * True when a face's corners are all apart. A few corners are compared pair by pair; past that, the corners being
 * finite (the callers check), two are the same point exactly when their numbers print the same once -0 is 0, so a set
 * of them is kept instead: every pair took minutes for a facet of a few hundred thousand corners.
 */
function apart(f: readonly number[]): boolean {
  const n = f.length / 3;
  if (n <= 16) {
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        if (f[3 * i] === f[3 * j] && f[3 * i + 1] === f[3 * j + 1] && f[3 * i + 2] === f[3 * j + 2]) return false;
      }
    }
    return true;
  }
  const seen = new Set<string>();
  for (let i = 0; i < f.length; i += 3) {
    const key = `${f[i] + 0},${f[i + 1] + 0},${f[i + 2] + 0}`;
    if (seen.has(key)) return false;
    seen.add(key);
  }
  return true;
}
