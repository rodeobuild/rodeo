// Checks how an MTEXT's rotation is read (read.ts, mtextEntity) against the DXF rules: its 11 and 21 (the x-axis
// direction) and 50 (a rotation in degrees: the DXF reference says radians, but the files programs write hold degrees, as
// ezdxf's mtext.py and dxflib note) are its own; an embedded object after 101 has groups of its own with
// the same codes, which must not turn the text. The entity is the first MTEXT of a file AutoCAD 2018 wrote with a
// negative extrusion (ezdxf's text_negative_extrusion.dxf): no direction of its own, so it is level.
// Run from web/:
//   npx tsx packages/dxf/src/dxfMtextRotation.check.ts

import { parseDxf } from "./read.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const MTEXT = `0\nMTEXT\n5\n38C\n330\n1F\n100\nAcDbEntity\n8\n0\n100\nAcDbMText\n10\n1657.956251725807\n20\n2717.727336589698\n30\n0.0\n40\n100.0\n41\n86.47421666845366\n46\n0.0\n71\n     1\n72\n     5\n1\nX\n7\nSimplex_100\n210\n0.0\n220\n0.0\n230\n-1.0\n73\n     1\n44\n1.0\n101\nEmbedded Object\n70\n     1\n10\n1.0\n20\n0.0\n30\n0.0\n11\n1657.956251725807\n21\n2717.727336589698\n31\n0.0\n40\n86.47421666845366\n41\n0.0\n42\n66.66666666666666\n43\n100.0\n71\n     2\n72\n     1\n44\n86.47421666845366\n45\n500.0\n73\n     0\n74\n     0\n46\n0.0\n`;

const dxf = (entity: string): string => `0\nSECTION\n2\nENTITIES\n${entity}0\nENDSEC\n0\nEOF\n`;
const first = (entity: string) => parseDxf(dxf(entity)).entities.find((e) => e.type === "MTEXT");

{
  const e = first(MTEXT);
  const shape = e?.shape as { kind: string; text: string; rotation: number; at: { x: number; y: number } } | undefined;
  check(shape?.kind === "text" && shape.text === "X", `the MTEXT reads as the text X (got ${shape?.text})`);
  check(!!shape && Math.abs(shape.rotation) < 1e-9, `no direction of its own: level, not turned by the embedded object's 11 (got ${shape?.rotation})`);
  check(!!shape && Math.abs(shape.at.x - 1657.956251725807) < 1e-9 && Math.abs(shape.at.y - 2717.727336589698) < 1e-9, "the insertion point is where the file puts it (world coordinates)");
}
{
  // its own rotation, in degrees, before the embedded object: the text turns by it
  const turned = MTEXT.replace("210\n0.0\n", "50\n30.5\n210\n0.0\n");
  const shape = first(turned)?.shape as { rotation: number } | undefined;
  check(!!shape && Math.abs(shape.rotation - 30.5) < 1e-9, `group 50 turns it, in degrees (got ${shape?.rotation})`);
}
{
  // its own x-axis direction turns it, with the embedded object's 11 and 21 still after 101
  const turned = MTEXT.replace("210\n0.0\n", "11\n0.0\n21\n1.0\n210\n0.0\n");
  const shape = first(turned)?.shape as { rotation: number } | undefined;
  check(!!shape && Math.abs(shape.rotation - 90) < 1e-9, `its own 11 and 21 turn it (got ${shape?.rotation})`);
}

if (failures) {
  console.log(`${failures} failed`);
  process.exit(1);
}
