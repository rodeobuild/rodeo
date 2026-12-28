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

// ---- the text's grammar ----

const mesh7 = (vertices: string, extra = ""): string =>
  `${extra}Objects:  {\n\tGeometry: 1, "Geometry::T", "Mesh" {\n\t\tVertices: ${vertices}\n\t\tPolygonVertexIndex: 0,1,-3,0,3,-2\n\t}\n\tModel: 2, "Model::T", "Mesh" {\n\t}\n}\nConnections:  {\n\tC: "OO",1,2\n}\n`;
const faces = (m: ReturnType<typeof parseFbxTs> | undefined): number => m?.parts.reduce((n, p) => n + p.starts.length - 1, 0) ?? -1;

{
  const bare = read(enc(mesh7("0,0,0,1,0,0,0,1,0,0,0,1", "FBXHeaderExtension:  {\n\tFBXVersion: 7400\n}\n")), "a text file with no comment at its head");
  check(faces(bare) === 2, "its two faces are read");
  const named = read(enc(mesh7("0,0,0,1,0,0,0,1,0,0,0,1", '; FBX 7.4.0 project file\n"Tool Settings":  {\n\t"Take 001":  {\n\t\tZoom: 1\n\t}\n}\n')), "a record named by a quoted text");
  check(faces(named) === 2, "the mesh after it is read");
  const nan = read(enc(mesh7("0,0,0,1,0,0,0,1,0,1.#QNAN,-1.#INF,0", "; FBX 7.4.0 project file\n")), "a corner written 1.#QNAN");
  check(faces(nan) === 1 && nan?.skipped["bad face"] === 1, `the face on it is left out and counted (${faces(nan)}, ${JSON.stringify(nan?.skipped)})`);
  const nan6 = read(file6(`\tModel: "Model::N", "Mesh" {\n\t\tVertices: 0,0,0,1,0,0,0,1,0,1.#NAN,0,0\n\t\tPolygonVertexIndex: 0,1,-3,0,3,-2\n\t}\n`), "the same in an FBX 6 list");
  check(faces(nan6) === 1, "the mesh's other face is read");
}

process.exitCode = failures ? 1 : 0;
