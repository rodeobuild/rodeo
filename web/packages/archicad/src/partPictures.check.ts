// The pictures library parts paint themselves with: found by name and by number, and laid on their cards.
//   node packages/archicad/src/partPictures.check.ts
import type { Body, BuildingModel, TextureImage } from "@rodeo.build/vwx/building";
import { flatFaces } from "@rodeo.build/format";
import type { LibraryFile } from "./libparts.ts";
import { laidOnCard, layPartPictures, packedPicture, partPictureFiles } from "./partPictures.ts";

let failed = 0;
const ok = (what: string, good: boolean, got?: unknown): void => {
  if (!good) failed++;
  console.log(`${good ? "ok  " : "FAIL"} ${what}${good ? "" : ` (${JSON.stringify(got)})`}`);
};
const near = (a: readonly number[], b: readonly number[]): boolean => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]!) < 1e-6);

/** A GDLP section: its signature, version, length, number, MIME type and picture. */
const section = (number: number, mime: string, bytes: number[]): number[] => {
  const type = [...new TextEncoder().encode(mime), 0];
  const u32 = (n: number): number[] => [n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24];
  return [...new TextEncoder().encode("PLDGWW"), 19, 0, ...u32(type.length + bytes.length), ...u32(number), ...type, ...bytes];
};
const one = section(1, "image/png", [1, 2, 3]);
const nine = section(9, "image/jpeg", [9, 8]);
const part = {
  guid: "p",
  fileName: "Tree.gsm",
  mime: "model/vnd.gs-gdl",
  bytes: Uint8Array.from([0, 0, ...one, ...nine]),
  gsm: { sections: [{ name: "GDLP", offset: 2, length: one.length }, { name: "GDLP", offset: 2 + one.length, length: nine.length }] },
} as unknown as LibraryFile;
const loose = { guid: "i", fileName: "Poster.jpg", mime: "image/jpeg", bytes: Uint8Array.from([7]), gsm: null } as LibraryFile;

const got = packedPicture(part, 9);
ok("a packed picture is found by its number", got?.mime === "image/jpeg" && near([...got.bytes], [9, 8]), got);
ok("a number the part doesn't have is none", packedPicture(part, 2) === null);

const card = (w: number, h: number, picture: Body["picture"], turn = 0): Body => {
  const [c, s] = [Math.cos(turn), Math.sin(turn)];
  const p = (x: number, z: number): number[] => [100 + x * c, 200 + x * s, z];
  return { ...flatFaces([[...p(0, 0), ...p(w, 0), ...p(w, h)], [...p(w, h), ...p(0, h), ...p(0, 0)]]), opacity: 35, picture };
};
const tree = card(4000, 5000, { key: "Tree.gsm#9", width: 4000, height: 5000, cutOut: true });
const model = (bodies: Body[]): BuildingModel => ({ materials: [], openings: [], objects: [{ bodies }] }) as unknown as BuildingModel;

const files = partPictureFiles(model([tree, card(1, 1, { key: "poster", width: 1, height: 1, cutOut: false }), card(1, 1, { key: "Other.gsm#1", width: 1, height: 1, cutOut: false })]), [part, loose]);
ok("the pictures bodies ask for, by number and by name", [...files.keys()].join() === "Tree.gsm#9,poster" && files.get("Tree.gsm#9")!.cutOut === true && !files.get("poster")!.cutOut, [...files.keys()]);

for (const turn of [0, 0.7, 2.5]) {
  const laid = laidOnCard({ ...tree, ...card(4000, 5000, tree.picture, turn) }, false)!;
  ok(`a card turned ${turn} takes one copy whole`, near(laid.uvs![0]!, [0, 0, 1, 0, 1, 1]) && near(laid.uvs![1]!, [1, 1, 0, 1, 0, 0]), laid.uvs);
}
const both = laidOnCard(tree, true)!;
ok("a tree's card gets a second across it", both.starts.length === 5 && both.uvs!.length === 4);
const second = Array.from(both.xyz).slice(18);
ok("standing on the same middle, square to the first", near([Math.min(...second.filter((_, i) => i % 3 === 1)), Math.max(...second.filter((_, i) => i % 3 === 1))], [-1800, 2200]) && second.every((v, i) => i % 3 !== 0 || Math.abs(v - 2100) < 1e-6), second);
ok("a person's narrow card stays one", laidOnCard(card(600, 1800, { key: "p", width: 600, height: 1800, cutOut: true }), true)!.starts.length === 3);
ok("a picture smaller than its panel repeats", near(laidOnCard(card(4000, 5000, { key: "p", width: 1000, height: 1000, cutOut: false }), false)!.uvs![0]!, [0, 0, 4, 0, 4, 5]));
const bent: Body = { ...flatFaces([[0, 0, 0, 1000, 0, 0, 1000, 0, 1000], [0, 0, 0, 1000, 900, 0, 0, 0, 1000]]), picture: tree.picture };
ok("a body that isn't flat is left to its faces' planes", laidOnCard(bent, true) === null);

const image = { image: Uint8Array.of(1), mime: "image/jpeg", width: 4, height: 5, color: [10, 90, 20], mask: { image: Uint8Array.of(1), mime: "image/png", width: 4, height: 5 }, previews: { large: Uint8Array.of(), small: Uint8Array.of() } } as TextureImage;
const m = model([tree, { ...tree }, card(4000, 5000, { key: "gone", width: 4000, height: 5000, cutOut: true })]);
layPartPictures(m, new Map([["Tree.gsm#9", image]]));
const [a, b, c] = m.objects[0]!.bodies;
ok("a found picture is laid: solid, in one material and texture", a!.opacity === undefined && a!.material === 0 && b!.material === 0 && m.materials.length === 1 && m.textures!.length === 1 && !a!.picture && a!.color!.g === 90, a);
ok("one not found leaves its card see-through", c!.opacity === 35 && c!.uvs === undefined);

console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
