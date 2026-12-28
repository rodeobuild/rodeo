// Checks that a model finds the files it names: a .gltf's buffer and picture, an .obj's library and the picture that
// names, from beside it on the disk (as the command line and the MCP server read) and from inside a zip. Run from web/:
//   npx tsx src/convert/beside.check.ts </dev/null

import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zipFiles } from "@rodeo.build/codecs";
import "./node.ts";
import { filesNamed } from "./beside.ts";
import { siblingOf } from "./besideNode.ts";
import { describe, readAny } from "./index.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const enc = new TextEncoder();
const png = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64"));
const corners = new Float32Array([0, 0, 0, 2, 0, 0, 0, 3, 0]);
const bin = new Uint8Array(corners.buffer);
const gltf = enc.encode(
  JSON.stringify({
    asset: { version: "2.0" },
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 }, material: 0 }] }],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 } } }],
    textures: [{ source: 0 }],
    images: [{ uri: "textures/old%20brick.png" }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: "VEC3" }],
    bufferViews: [{ buffer: 0, byteLength: 36 }],
    buffers: [{ uri: "My Scene.bin", byteLength: 36 }],
  }),
);
const obj = enc.encode("mtllib My Shed.mtl\nv 0 0 0\nv 2 0 0\nv 0 3 0\nvt 0 0\nvt 1 0\nvt 0 1\nusemtl wall\nf 1/1 2/2 3/3\n");
const mtl = enc.encode("newmtl wall\nKd 1 0 0\nmap_Kd -s 1 1 1 old brick.png\n");

const all = new Map([["My Scene.bin", bin], ["old brick.png", png], ["My Shed.mtl", mtl]]);
const asked: string[] = [];
const sibling = async (name: string): Promise<Uint8Array | null> => {
  asked.push(name);
  return [...all].find(([n]) => n.toLowerCase() === name.toLowerCase())?.[1] ?? null;
};

{
  const got = await filesNamed("glb", gltf, sibling);
  check([...got.keys()].sort().join() === "my scene.bin,old brick.png", `a .gltf's buffer and picture, spaces and %20 and all (${[...got.keys()].join()})`);
  const lib = await filesNamed("obj", obj, sibling);
  check([...lib.keys()].sort().join() === "my shed.mtl,old brick.png", `an .obj's library, and the picture that names after its options (${[...lib.keys()].join()})`);
  asked.length = 0;
  await filesNamed("glb", enc.encode("glTF buffer.bin"), sibling);
  await filesNamed("stl", enc.encode("solid a.png"), sibling);
  check(asked.length === 0, "a .glb and a format that names nothing ask for nothing");
}

const dir = mkdtempSync(join(tmpdir(), "rodeo-beside-"));
try {
  for (const [name, bytes] of all) writeFileSync(join(dir, name.toUpperCase()), bytes);
  for (const [name, bytes] of [["a.gltf", gltf], ["a.obj", obj]] as const) {
    const disk = describe(await readAny(bytes, name, { sibling: siblingOf(join(dir, name)) }));
    check(disk.totalObjects === 1, `${name} opens with its files beside it on the disk`);
    const zipped = zipFiles([[`shed/${name}`, bytes], ...[...all].map(([n, b]): [string, Uint8Array] => [`shed/textures/${n}`, b])]);
    const from = await readAny(zipped, "shed.zip");
    check(describe(from).totalObjects === 1 && from.name === name, `${name} opens from a zip that holds its files`);
  }
  // a picture kept in a folder beside the model, as most exporters write one
  const texturesOf = async (): Promise<number> => (await filesNamed("glb", gltf, siblingOf(join(dir, "a.gltf")))).size - 1;
  check((await texturesOf()) === 1, "the picture beside it is on the model");
  mkdirSync(join(dir, "textures"));
  renameSync(join(dir, "OLD BRICK.PNG"), join(dir, "textures", "old brick.png"));
  check((await texturesOf()) === 1, "and one in a textures folder there");
  mkdirSync(join(dir, "other"));
  renameSync(join(dir, "textures", "old brick.png"), join(dir, "other", "old brick.png"));
  check((await texturesOf()) === 0, "but not one in any other folder");
  // a USD layer that references another, whose picture is beside them
  const tri = "def Mesh \"T\"\n{\n    int[] faceVertexCounts = [3]\n    int[] faceVertexIndices = [0, 1, 2]\n    point3f[] points = [(0, 0, 0), (1, 0, 0), (0, 1, 0)]\n}\n";
  writeFileSync(join(dir, "part.usda"), `#usda 1.0\n${tri}`);
  writeFileSync(join(dir, "middle.usda"), '#usda 1.0\n(\n    defaultPrim = "M"\n)\ndef Xform "M" (\n    references = @./part.usda@</T>\n)\n{\n}\n');
  const usd = enc.encode('#usda 1.0\n(\n    defaultPrim = "R"\n)\ndef Xform "R" (\n    references = @./middle.usda@\n)\n{\n}\n');
  check(describe(await readAny(usd, "r.usda", { sibling: siblingOf(join(dir, "r.usda")) })).totalObjects === 1, "a USD file opens with the layers it references, one through another");
  const alone = await readAny(gltf, "a.gltf").then(
    () => "",
    (e: Error) => e.message,
  );
  check(/My Scene\.bin/.test(alone), `a .gltf on its own says what it needs (${alone})`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}

process.exit(failures ? 1 : 0);
