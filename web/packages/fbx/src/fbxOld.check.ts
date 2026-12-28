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
  if (m) check(m.frame?.mm === 25.4 && !m.frame.yUp, `it is read in inches with z up (${JSON.stringify(m.frame)})`);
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
  const nan = read(enc(mesh7("0,0,0,1,0,0,0,1,0,1.#QNAN,-1.#INF,0.#INF", "; FBX 7.4.0 project file\n")), "a corner written 1.#QNAN");
  check(faces(nan) === 1 && nan?.skipped["bad face"] === 1, `the face on it is left out and counted (${faces(nan)}, ${JSON.stringify(nan?.skipped)})`);
  const nan6 = read(file6(`\tModel: "Model::N", "Mesh" {\n\t\tVertices: 0,0,0,1,0,0,0,1,0,1.#NAN,0,0\n\t\tPolygonVertexIndex: 0,1,-3,0,3,-2\n\t}\n`), "the same in an FBX 6 list");
  check(faces(nan6) === 1, "the mesh's other face is read");
}

// ---- blend shapes left switched on ----

{
  const shaped = (percent: number): Uint8Array =>
    enc(
      `; FBX 7.4.0 project file\nObjects:  {\n\tGeometry: 1, "Geometry::T", "Mesh" {\n\t\tVertices: 0,0,0,1,0,0,0,1,0\n\t\tPolygonVertexIndex: 0,1,-3\n\t}\n\tGeometry: 4, "Geometry::Half", "Shape" {\n\t\tIndexes: 1\n\t\tVertices: 2,0,0\n\t}\n\tGeometry: 6, "Geometry::Full", "Shape" {\n\t\tIndexes: 1\n\t\tVertices: 4,0,0\n\t}\n\tModel: 2, "Model::T", "Mesh" {\n\t}\n\tDeformer: 3, "Deformer::", "BlendShape" {\n\t}\n\tDeformer: 5, "SubDeformer::", "BlendShapeChannel" {\n\t\tDeformPercent: ${percent}\n\t\tFullWeights: 50,100\n\t}\n}\nConnections:  {\n\tC: "OO",1,2\n\tC: "OO",3,1\n\tC: "OO",5,3\n\tC: "OO",4,5\n\tC: "OO",6,5\n}\n`,
    );
  for (const [percent, x] of [[0, 1], [25, 2], [50, 3], [75, 4], [100, 5], [-50, -1]] as const) {
    const m = read(shaped(percent), `a blend shape at ${percent}%`);
    check(m?.parts[0]?.xyz[3] === x, `its corner is at ${x} (${m?.parts[0]?.xyz[3]})`);
  }
}

// ---- a mesh of edges alone ----

{
  // a triangle's three edges, then one apart
  const m = read(enc(mesh7("0,0,0,1,0,0,0,1,0,0,0,1,1,0,1", "; FBX 7.4.0 project file\n").replace("0,1,-3,0,3,-2", "0,-2,1,-3,2,-1,3,-5")), "a mesh of edges");
  const lines = m?.tree?.top.lines;
  check(lines?.length === 2 && lines[0]!.closed && lines[0]!.points.length === 9 && !lines[1]!.closed, `its edges are lines, those that run on joined (${JSON.stringify(lines)})`);
  check(!m?.skipped["bad face"], "nothing is counted as a bad face");
}

// ---- FBX before 6000: no Objects, models at the top ----

{
  const channel = (letter: string, x: number, y: number, z: number): string =>
    `\t\tChannel: "${letter}" {\n${[["X", x], ["Y", y], ["Z", z]].map(([a, v]) => `\t\t\tChannel: "${a}" {\n\t\t\t\tDefault: ${v}\n\t\t\t}\n`).join("")}\t\t}\n`;
  const transform = (t: number[], s: number[]): string => `\tChannel: "Transform" {\n${channel("T", t[0]!, t[1]!, t[2]!)}${channel("S", s[0]!, s[1]!, s[2]!)}\t}\n`;
  const box = 'Model: "Model::Box" {\n\tMaterial: "Material::Red" {\n\t\tDiffuse: 1,0,0\n\t\tAlpha: 0.5\n\t}\n\tVertices: 0,0,0,1,0,0,0,1,0\n\tPolygonVertexIndex: 0,1,-3\n\tMaterialAssignation: "AllSame"\n\tMaterials: 0\n}\n';
  const root = (channels: string): string => `Model: "Model::Root" {\n${channels}\tChildren: "Model::Box"\n}\n`;
  // FBX 5000 keeps a model's channels in it, 5800 in the take
  const kept = read(enc(`; FBX 5.0.0 project file\n${root(transform([10, 0, 0], [2, 2, 2]))}${box}`), "a 5000 file");
  const taken = read(enc(`; FBX 5.8.0 project file\n${root("")}${box}Takes:  {\n\tCurrent: "Take 001"\n\tTake: "Take 001" {\n\t\tModel: "Model::Root" {\n${transform([10, 0, 0], [2, 2, 2])}\t\t}\n\t}\n}\n`), "a 5800 file");
  for (const [m, what] of [[kept, "5000"], [taken, "5800"]] as const) {
    const p = m?.parts[0];
    check(!!p && faces(m) === 1 && p.xyz[0] === 10 && p.xyz[3] === 12, `${what}: the mesh is placed by the model that names it (${p ? [...p.xyz] : "no part"})`);
    check(p?.color?.r === 1 && p.color.g === 0 && p.opacity === 0.5, `${what}: it has its material's colour and alpha`);
  }
}

{
  const m = read(enc('; FBX 5.8.0 project file\nModel: "Model::Sun" {\n\tType: "Light"\n\tLightType: 1\n\tIntensity: 100\n}\nModel: "Model::T" {\n\tVertices: 0,0,0,1,0,0,0,1,0\n\tPolygonVertexIndex: 0,1,-3\n}\n'), "a 5800 light");
  const d = m?.lights?.[0]?.direction;
  check(m?.lights?.[0]?.kind === "directional" && !!d && Math.abs(d[2]! + 1) < 1e-12, `it is read, aiming down its -Z (${JSON.stringify(m?.lights)})`);
}

// ---- FBX 6 keeps a light in its Model ----

{
  const m = read(file6('\tModel: "Model::Lamp", "Light" {\n\t\tProperties60:  {\n\t\t\tProperty: "Lcl Translation", "Lcl Translation", "A+",1,2,3\n\t\t\tProperty: "LightType", "enum", "",0\n\t\t\tProperty: "Intensity", "Intensity", "A+",50\n\t\t}\n\t}\n'), "an FBX 6 light");
  check(m?.lights?.length === 1 && m.lights[0]!.kind === "point" && m.lights[0]!.brightness === 0.5 && m.lights[0]!.at[2] === 3, `it is read (${JSON.stringify(m?.lights)})`);
}

// ---- binary, either byte order ----

/** A 7400 binary file of one mesh, its triangle's corners an array of doubles, written in the byte order given. */
function binary(big: boolean): Uint8Array {
  const out: number[] = [];
  const num = (size: number, write: (dv: DataView, little: boolean) => void): number[] => {
    const dv = new DataView(new ArrayBuffer(size));
    write(dv, !big);
    return [...new Uint8Array(dv.buffer)];
  };
  const u32 = (v: number): number[] => num(4, (dv, le) => dv.setUint32(0, v, le));
  const text = (s: string): number[] => [...enc(s)];
  const S = (s: string): number[] => [83, ...u32(s.length), ...text(s)];
  const L = (v: number): number[] => [76, ...num(8, (dv, le) => dv.setBigInt64(0, BigInt(v), le))];
  const array = (code: "d" | "i", values: number[]): number[] => {
    const size = code === "d" ? 8 : 4;
    const data = values.flatMap((v) => num(size, (dv, le) => (code === "d" ? dv.setFloat64(0, v, le) : dv.setInt32(0, v, le))));
    return [code.charCodeAt(0), ...u32(values.length), ...u32(0), ...u32(data.length), ...data];
  };
  type Rec = [string, number[][], Rec[]?];
  const record = ([name, props, kids]: Rec): void => {
    const start = out.length;
    const data = props.flat();
    out.push(...u32(0), ...u32(props.length), ...u32(data.length), name.length, ...text(name), ...data);
    if (kids) {
      for (const k of kids) record(k);
      out.push(...new Array<number>(13).fill(0));
    }
    out.splice(start, 4, ...u32(out.length));
  };
  out.push(...text("Kaydara FBX Binary  "), 0, 0x1a, big ? 1 : 0, ...u32(7400));
  record(["Objects", [], [
    ["Geometry", [L(1), S("T"), S("Mesh")], [["Vertices", [array("d", [0, 0, 0, 2, 0, 0, 0, 3, 0])]], ["PolygonVertexIndex", [array("i", [0, 1, -3])]]]],
    ["Model", [L(2), S("T"), S("Mesh")]],
  ]]);
  record(["Connections", [], [["C", [S("OO"), L(1), L(2)]]]]);
  out.push(...new Array<number>(13).fill(0));
  return Uint8Array.from(out);
}

{
  const little = read(binary(false), "a little-endian binary file");
  const big = read(binary(true), "the same file big-endian");
  check(!!little && !!big && faces(big) === 1 && !differ(big, little), "they read the same");
}

process.exitCode = failures ? 1 : 0;
