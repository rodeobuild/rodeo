// What older and unusual FBX files hold, on small files made up here: read.ts and fbx.wasm give the same, and the
// right thing. Run from web/: npx tsx packages/fbx/src/fbxOld.check.ts </dev/null

import { readFileSync } from "node:fs";
import { differ } from "@rodeo.build/format";
import { parseFbx as parseFbxTs } from "./read.ts";
import { wasm } from "./index.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

await wasm.use(readFileSync(new URL("../fbx.wasm", import.meta.url)));

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

/** read.ts's model, checked to be fbx.wasm's too; undefined (and a failure) when either refuses the file */
function read(file: Uint8Array, what: string): ReturnType<typeof parseFbxTs> | undefined {
  try {
    const ts = parseFbxTs(file);
    const rust = wasm.strict(0, [file]);
    const d = differ(rust, ts);
    check(!d, `${what}: the module reads it as the TypeScript does${d ? ` (${d})` : ""}`);
    return ts;
  } catch (e) {
    check(false, `${what}: ${(e as Error).message}`);
    return undefined;
  }
}

// ---- FBX 6: the units and axes are in a GlobalSettings inside Objects ----

const settings6 = (up: number, front: number, frontSign: number, unit: number): string => `	GlobalSettings:  {
		Version: 1000
		Properties60:  {
			Property: "UpAxis", "int", "",${up}
			Property: "FrontAxis", "int", "",${front}
			Property: "FrontAxisSign", "int", "",${frontSign}
			Property: "CoordAxis", "int", "",0
			Property: "UnitScaleFactor", "double", "",${unit}
		}
	}
`;
const triangle6 = (name: string, extra = ""): string => `	Model: "Model::${name}", "Mesh" {
		Version: 232
		Vertices: 0,0,0,1,0,0,0,1,0
		PolygonVertexIndex: 0,1,-3
	}
${extra}`;
const file6 = (objects: string, connections = ""): Uint8Array =>
  enc(`; FBX 6.1.0 project file\nObjects:  {\n${objects}}\nConnections:  {\n${connections}}\n`);

{
  const m = read(file6(triangle6("A", settings6(2, 1, -1, 2.54))), "an FBX 6 file in inches with z up");
  if (m) check(m.frame.mm === 25.4 && !m.frame.yUp, `it is read in inches with z up (${JSON.stringify(m.frame)})`);
}

process.exitCode = failures ? 1 : 0;
