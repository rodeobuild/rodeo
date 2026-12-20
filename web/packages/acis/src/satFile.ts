// An ACIS file (.sat or .sab) on its own, read into a tree of parts, as step.ts reads a STEP file. The
// bodies come from acis.ts, are grouped by the colour their faces and bodies give (a face's colour gives
// its own part; the rest take the body's), each group is written as STEP and meshed by OpenCascade
// (brepStep.ts), and the triangles are the parts. The file's coordinates are kept in its own units; the
// frame says how many millimetres one unit is (the header's scale, or 1 when the header gives none).
// Bodies that don't read, and faces left out by their surface's kind, are counted in `skipped`.

import { parseAcisReport } from "./route.ts";
import type { BrepBody, BrepFace, V3 } from "@rodeo.build/brep";
import { meshBreps, writeBrep } from "@rodeo.build/brep";
import type { MeshFile } from "@rodeo.build/vwx/meshFile";
import { FacesBuilder, type MeshPart } from "@rodeo.build/format";
import type { Occt } from "@rodeo.build/brep";

/** A part's colour when its file gives none: a mid grey. */
const DEFAULT_GREY = { r: 0.7, g: 0.7, b: 0.7 };

/**
 * An ACIS file's bodies as a tree of parts, in the file's units with the frame's millimetres per unit. `occt`
 * gives an occt-import-js instance (the same one for the whole file). Throws with the reason when no body reads.
 */
export async function parseSat(bytes: Uint8Array, occt: () => Promise<Occt>): Promise<MeshFile> {
  const report = parseAcisReport(bytes);
  const skipped: Record<string, number> = {};
  for (const failure of report.failed) {
    const why = failure.record < 0 ? "file part not read" : "body not read";
    skipped[why] = (skipped[why] ?? 0) + 1;
  }
  if (report.bodies.length === 0) {
    const reason = report.failed[0]?.reason;
    throw new Error(reason ? `no body in this ACIS file could be read: ${reason}` : "this ACIS file has no bodies");
  }
  const lib = await occt();
  const parts: MeshPart[] = [];
  for (const [i, body] of report.bodies.entries()) {
    const name = `Body ${i + 1}`;
    const groups = groupsOf(body, skipped);
    let meshed = 0;
    for (const group of groups) {
      const { skipped: notWritten } = writeBrep([group.body]);
      if (notWritten) skipped["face not written to STEP"] = (skipped["face not written to STEP"] ?? 0) + notWritten;
      const triangles = meshBreps(lib, [[group.body]])[0];
      if (!triangles || triangles.length === 0) continue;
      // each nine numbers a triangle; a tail of fewer is kept as a face of its own (triangleRows's tail)
      const faces = new FacesBuilder();
      let i = 0;
      for (; i + 9 <= triangles.length; i += 9) faces.add(triangles.subarray(i, i + 9));
      if (i < triangles.length) faces.add(triangles.subarray(i));
      parts.push({ name, ...faces.done(), color: group.colour ?? DEFAULT_GREY });
      meshed++;
    }
    if (meshed === 0) skipped["body with no triangles"] = (skipped["body with no triangles"] ?? 0) + 1;
  }
  const scale = report.mmPerUnit;
  const warnings = [
    `ACIS ${report.form.toUpperCase()} version ${report.version}: one unit is ${scale} mm (the file's header scale, or 1 when it gives none); coordinates are in those units`,
  ];
  // as step.ts does, the parts sit in the tree's top node, so the import builds them as its assembly does
  return {
    parts: [],
    skipped,
    frame: { mm: scale, yUp: false },
    warnings,
    tree: { symbols: [], top: { parts, groups: [], instances: [] } },
  };
}

/**
 * A body's faces grouped by colour: each group is a body of its own holding those faces, with the colour its
 * faces share. Faces whose surface is of a kind the reader doesn't know are left out and counted by that kind.
 */
function groupsOf(body: BrepBody, skipped: Record<string, number>): { body: BrepBody; colour: { r: number; g: number; b: number } | undefined }[] {
  const byKey = new Map<string, { colour: V3 | undefined; shells: BrepFace[][] }>();
  for (const shell of body.shells) {
    const perKey = new Map<string, BrepFace[]>();
    for (const face of shell.faces) {
      if (face.surface.kind === "unknown") {
        // "spline-surface ref" counts as "spline ref face", so the import's note reads "4 spline ref faces"
        const why = `${face.surface.name.replace(/-surface\b/, "")} face`;
        skipped[why] = (skipped[why] ?? 0) + 1;
        continue;
      }
      const colour = face.colour ?? body.colour;
      const key = colour ? colour.join(",") : "none";
      const list = perKey.get(key) ?? [];
      list.push(face);
      perKey.set(key, list);
      if (!byKey.has(key)) byKey.set(key, { colour, shells: [] });
    }
    for (const [key, faces] of perKey) byKey.get(key)!.shells.push(faces);
  }
  return [...byKey.values()].map((g) => ({
    body: { shells: g.shells.map((faces) => ({ faces })), ...(g.colour ? { colour: g.colour } : {}) },
    colour: g.colour ? { r: g.colour[0], g: g.colour[1], b: g.colour[2] } : undefined,
  }));
}

