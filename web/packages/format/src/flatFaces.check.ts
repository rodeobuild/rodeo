// Flat faces: the flat form holds the same numbers as one array a face, both ways, and the builder makes the same.
import { FacesBuilder, faceAt, faceCount, faceUvsAt, facesOf, flatFaces, flatUvs, uvsOf } from "./flatFaces.ts";

let failed = 0;
const check = (ok: boolean, what: string) => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
};
const same = (a: ArrayLike<number>[], b: ArrayLike<number>[]) =>
  a.length === b.length && a.every((f, i) => f.length === b[i].length && Array.from(f).every((v, k) => Object.is(v, b[i][k])));

const faces = [[0, 0, 0, 1, 0, 0, 1, 1, 0], [0, 0, 1, 1, 0, 1, 1, 1, 1, 0, 1, 1], [-0, Number.MIN_VALUE, 1e308, 2, 3, 4, 5, 6, 7]];
const flat = flatFaces(faces);
check(faceCount(flat) === 3 && Array.from(flat.starts).join() === "0,9,21,30", "starts count each face's numbers, with the end");
check(same(facesOf(flat), faces), "faces come back with the same numbers, -0 and the smallest kept");
check(Object.is(faceAt(flat, 2)[0], -0) && faceAt(flat, 1).length === 12, "a face is a view of its own corners");
const empty = flatFaces([]);
check(faceCount(empty) === 0 && empty.xyz.length === 0 && empty.starts.length === 1, "no faces: empty xyz, starts [0]");

const uvs = [[0, 0, 1, 0, 1, 1], [0, 0, 1, 0, 1, 1, 0, 1], [0, 0, 1, 0, 1, 1]];
const fu = { ...flat, ...flatUvs(uvs, flat.starts) };
check(fu.uvStarts === undefined && same(uvsOf(fu), uvs), "places that follow the corners need no starts of their own");
const odd = [[0, 0], [], [1, 1, 2, 2, 3, 3]];
const fo = { ...flat, ...flatUvs(odd, flat.starts) };
check(fo.uvStarts !== undefined && same(uvsOf(fo), odd) && faceUvsAt(fo, 1).length === 0, "places that do not follow keep their own starts");

const b = new FacesBuilder();
for (let i = 0; i < 1000; i++) {
  b.face();
  for (let k = 0; k < 3 + (i % 3); k++) b.corner(i, k, -i);
}
b.add([9, 8, 7, 6, 5, 4, 3, 2, 1]);
const built = b.done();
const want: number[][] = [];
for (let i = 0; i < 1000; i++) {
  const f: number[] = [];
  for (let k = 0; k < 3 + (i % 3); k++) f.push(i, k, -i);
  want.push(f);
}
want.push([9, 8, 7, 6, 5, 4, 3, 2, 1]);
check(same(facesOf(built), want) && built.xyz.length === built.starts[faceCount(built)], "the builder makes the same faces, trimmed to size");

console.log(failed ? `${failed} failed` : "all passed");
if (failed) process.exitCode = 1;
