// Checks the WGSL pointer rewrite (wgslPointers.ts) on the path tracer's own shader modules: before the rewrite each
// wavefront kernel has straight pointer indexing (as Edge 113 refuses it), after it none is left, the rewrite is
// idempotent, and a name that is not a pointer in its file is left alone. Reads the installed three-gpu-pathtracer
// sources (nothing is written). DOM-free.
//
// Run: cd web && npx tsx src/features/render/wgslPointers.check.ts

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { bareIndexes, fixPointerIndexing, pointerNames } from "./wgslPointers.ts";

let failures = 0;
function check(label: string, ok: boolean): void {
  if (!ok) failures++;
  console.log(`${ok ? "ok  " : "FAIL"} ${label}`);
}

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith(".js") ? [p] : [];
  });
}

const modules = join(import.meta.dirname, "../../../node_modules");
const files = [...walk(join(modules, "three-gpu-pathtracer/src")), ...walk(join(modules, "three-mesh-bvh/src"))];
const withPointers = files.filter((f) => pointerNames(readFileSync(f, "utf8")).length > 0);
check("the installed path tracer has files with pointer names to rewrite", withPointers.length >= 5);

let before = 0;
let after = 0;
let idempotent = true;
for (const f of withPointers) {
  const code = readFileSync(f, "utf8");
  before += bareIndexes(code).length;
  const fixed = fixPointerIndexing(code);
  after += bareIndexes(fixed).length;
  if (fixPointerIndexing(fixed) !== fixed) idempotent = false;
}
check(`straight pointer indexing is present before the rewrite (${before} uses)`, before > 0);
check(`no straight pointer indexing is left after it (${after} left)`, after === 0);
check("the rewrite is idempotent", idempotent);

const kernel = "let q = &queue_u; let pixelQueue = &queue_g; let i = atomicAdd( &pixelQueue[ 1u ], 1u ); pixelQueue[ 0u ] = 0u; let n = q.x; other.pixelQueue[0] = 1;";
const fixedKernel = fixPointerIndexing(kernel);
check("a pointer's index and member are dereferenced", fixedKernel.includes("atomicAdd( &(*pixelQueue)[ 1u ]") && fixedKernel.includes("(*pixelQueue)[ 0u ] = 0u") && fixedKernel.includes("let n = (*q).x"));
check("a dereferenced use is not dereferenced twice", fixPointerIndexing(fixedKernel) === fixedKernel);
check("a member of another object with the same name is left alone", fixedKernel.includes("other.pixelQueue[0]"));
check("the declaration of the pointer is kept", fixedKernel.includes("let q = &queue_u;") && fixedKernel.includes("let pixelQueue = &queue_g;"));
const twoFns = "fn a( r: ptr<function, Ray> ) -> f32 { return (*r).t; } fn b( ) -> f32 { let r = Ray(); return r.t; }";
check("a name that is a pointer in one function is a value in another, and only the pointer is dereferenced", fixPointerIndexing(twoFns).includes("return (*r).t; } fn b( ) -> f32 { let r = Ray(); return r.t; }"));
const param = "fn f( buf: ptr<storage, array<vec4f>, read_write> ) -> vec4f { return buf[ 3 ]; }";
check("a pointer parameter is dereferenced", fixPointerIndexing(param).includes("return (*buf)[ 3 ];"));

if (failures > 0) {
  console.log(`${failures} check(s) failed`);
  process.exit(1);
}
console.log("all wgslPointers checks pass");
