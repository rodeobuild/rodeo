// Checks writing a drawing as a .rodeo file (rodeoOut.ts): rodeoBlob of a blank drawing with two kept files reads
// back with readRodeoIndex; writeRodeoToFile through a fake FileSystemFileHandle (sequential and positional writes,
// a swap file that replaces the file at close) reads back the same kept files and model; a second save over the
// file, whose kept files are slices of the first, reads them before replacing it; and the test that decides whether
// a held part's file is replaced (cut, fileOf, isReplaced). A drawing with held parts big enough to be held (256 MB)
// is not built here: the held-part load itself isn't run. No DOM, so it runs under Node.
// Run from web/: npx tsx src/app/rodeoOut.check.ts

import assert from "node:assert/strict";
import { blobSource, openVwx } from "@rodeo.build/vwx";
import { readEntry, readRodeoIndex, RODEO_MODEL_PATH } from "@rodeo.build/vwx/rodeoFile";
import { keepSource, sourcesOf } from "./drawingSources.ts";
import { blankDrawing } from "@rodeo.build/vwx/blank";
import { rodeoBlob, writeRodeoToFile } from "./rodeoOut.ts";
import { cut, fileOf, isReplaced } from "./writeOut.ts";

let checks = 0;
function pass(label: string): void {
  checks++;
  void label;
}

/**
 * A handle that keeps its file as bytes: writes go to a copy that replaces the file at close (as a swap file does).
 * A write at a position moves the cursor to its end, as the browser's writer and the desktop shell's do.
 */
function fakeHandle(name: string, initial: Uint8Array): FileSystemFileHandle & { patches: number; sequential: number } {
  let contents = initial;
  const handle = {
    patches: 0,
    sequential: 0,
    async getFile(): Promise<File> {
      return new File([contents as BlobPart], name, { lastModified: 1 });
    },
    async createWritable() {
      let buf = new Uint8Array(0);
      let cursor = 0;
      const ensure = (n: number): void => {
        if (n > buf.length) {
          const grown = new Uint8Array(n);
          grown.set(buf);
          buf = grown;
        }
      };
      return {
        async write(d: Uint8Array | { type: "write"; position: number; data: Uint8Array }): Promise<void> {
          if (d instanceof Uint8Array) {
            handle.sequential++;
            ensure(cursor + d.length);
            buf.set(d, cursor);
            cursor += d.length;
          } else {
            handle.patches++;
            ensure(d.position + d.data.length);
            buf.set(d.data, d.position);
            cursor = d.position + d.data.length;
          }
        },
        async close(): Promise<void> {
          contents = buf.slice(0, Math.max(cursor, buf.length));
        },
        async abort(): Promise<void> {},
      };
    },
  };
  return handle as unknown as FileSystemFileHandle & { patches: number; sequential: number };
}

function drawing(): ReturnType<typeof openVwx> {
  return openVwx(blankDrawing("mm"), "Untitled 1.rodeo");
}

const dec = new TextDecoder();

// A: the blob in memory
const session = drawing();
keepSource(session, { name: "house.3dm", format: "3dm", role: "opened", blob: new Blob(["3dm bytes"]), extras: { "rhino-prints": { objects: [1, 2] } } });
keepSource(session, { name: "plan.dwg", format: "dwg", role: "imported", blob: new Blob(["dwg bytes"]) });
const blob = await rodeoBlob(session, "a.rodeo");
const memFile = new File([blob], "Untitled 1.rodeo");
const memIndex = await readRodeoIndex(blobSource(memFile));
assert.equal(memIndex.manifest.sources.length, 2);
assert.deepEqual(memIndex.manifest.sources.map((s) => s.id), ["s1", "s2"]);
assert.deepEqual(memIndex.manifest.sources.map((s) => [s.name, s.format, s.role, s.edited]), [
  ["house.3dm", "3dm", "opened", false],
  ["plan.dwg", "dwg", "imported", false],
]);
assert.equal(dec.decode(await readEntry(blobSource(memFile), memIndex.entries.get(memIndex.manifest.sources[0].path)!)), "3dm bytes");
assert.equal(dec.decode(await readEntry(blobSource(memFile), memIndex.entries.get(memIndex.manifest.sources[1].path)!)), "dwg bytes");
pass("rodeoBlob: sources read back by name, format, role and bytes");
const extrasPath = memIndex.manifest.sources[0].extras["rhino-prints"];
assert.ok(extrasPath, "the Rhino prints are an entry of their own");
assert.deepEqual(JSON.parse(dec.decode(await readEntry(blobSource(memFile), memIndex.entries.get(extrasPath)!))), { objects: [1, 2] });
pass("rodeoBlob: extras written as JSON");
const modelBack = openVwx(await readEntry(blobSource(memFile), memIndex.model), "Untitled 1.rodeo");
assert.equal(modelBack.doc.layers().length, session.doc.layers().length, "the model reads back as a drawing with the same layers");
assert.equal(memIndex.model.path, RODEO_MODEL_PATH);
pass("rodeoBlob: model reads back as the same drawing");

// B: streamed to a handle
const handle = fakeHandle("Untitled 1.rodeo", new Uint8Array(0));
await writeRodeoToFile(session, handle, { name: "a.rodeo", follow: true });
assert.ok(handle.patches > 0, "the headers are patched in place, as writeToFile does");
const onDisk = await handle.getFile();
const diskIndex = await readRodeoIndex(blobSource(onDisk));
assert.deepEqual(diskIndex.manifest.sources.map((s) => s.name), ["house.3dm", "plan.dwg"]);
assert.equal(dec.decode(await readEntry(blobSource(onDisk), diskIndex.entries.get(diskIndex.manifest.sources[0].path)!)), "3dm bytes");
assert.equal(dec.decode(await readEntry(blobSource(onDisk), diskIndex.entries.get(diskIndex.manifest.sources[1].path)!)), "dwg bytes");
const diskModel = await readEntry(blobSource(onDisk), diskIndex.model);
assert.deepEqual(diskModel, await readEntry(blobSource(memFile), memIndex.model), "the model is the same bytes as the in-memory one");
pass("writeRodeoToFile: file reads back the same sources and model as rodeoBlob");

// the kept files are re-pointed at the new file's copies, so they read from it
const kept = sourcesOf(session);
assert.equal(fileOf(kept[0].blob)?.name, "Untitled 1.rodeo");
assert.equal(dec.decode(new Uint8Array(await kept[0].blob.arrayBuffer())), "3dm bytes");
pass("writeRodeoToFile: kept files read from the new file after the save");

// a second save over the same file, whose kept files are slices of the first: read before the file is replaced
await writeRodeoToFile(session, handle, { name: "a.rodeo", follow: true });
const again = await readRodeoIndex(blobSource(await handle.getFile()));
assert.equal(dec.decode(await readEntry(blobSource(await handle.getFile()), again.entries.get(again.manifest.sources[1].path)!)), "dwg bytes");
assert.equal(dec.decode(new Uint8Array(await sourcesOf(session)[1].blob.arrayBuffer())), "dwg bytes");
pass("writeRodeoToFile: saved over itself, the kept files come through");

// C: the held-part rule's decision: is a blob cut from the file replaced
const first = new File([new Uint8Array(100)], "a.rodeo", { lastModified: 5 });
const slice = cut(first, 10, 20);
assert.equal(fileOf(slice), first);
assert.equal(isReplaced(slice, first), true, "a slice of the file is replaced with it");
assert.equal(isReplaced(slice, new File([new Uint8Array(100)], "a.rodeo", { lastModified: 5 })), true, "the same file, read again, is the same");
assert.equal(isReplaced(slice, new File([new Uint8Array(100)], "a.rodeo", { lastModified: 6 })), false, "a file changed on disk is not");
assert.equal(isReplaced(slice, new File([new Uint8Array(100)], "b.rodeo", { lastModified: 5 })), false, "another file isn't");
assert.equal(isReplaced(new Blob(["x"]), first), false, "a blob cut from nothing isn't");
assert.equal(isReplaced(undefined, first), false);
pass("isReplaced: slices of the file being replaced are found, others aren't");

// D: a kept file the browser can't read any more (changed on disk since it was picked) is left out, with a notice,
// and the save goes on with the rest
const told: string[] = [];
(globalThis as { document?: unknown }).document = { getElementById: () => null };
const warn = console.warn;
console.warn = (m: string) => void told.push(m);
const lostSession = drawing();
class Unreadable extends Blob {
  override slice(): Blob {
    return { arrayBuffer: () => Promise.reject(new DOMException("changed", "NotReadableError")) } as unknown as Blob;
  }
}
keepSource(lostSession, { name: "gone.skp", format: "skp", role: "opened", blob: new Unreadable(["skp bytes"]) });
keepSource(lostSession, { name: "plan.dwg", format: "dwg", role: "imported", blob: new Blob(["dwg bytes"]) });
const lostIndex = await readRodeoIndex(blobSource(new File([await rodeoBlob(lostSession, "lost.rodeo")], "lost.rodeo")));
console.warn = warn;
assert.deepEqual(lostIndex.manifest.sources.map((s) => s.name), ["plan.dwg"], "only the readable kept file is written");
assert.deepEqual(sourcesOf(lostSession).map((s) => s.name), ["plan.dwg"], "the drawing lets go of the unreadable one");
assert.equal(told.length, 1);
assert.match(told[0], /gone\.skp changed on disk/);
pass("rodeoBlob: an unreadable kept file is left out with a notice");

console.log(`rodeoOut.check: ${checks} checks passed`);
