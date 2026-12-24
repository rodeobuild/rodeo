// Checks which drawings may sleep and what the note of the open drawings keeps (asleep.ts), on real
// sessions with a stand-in shell. Under Node. Run from web/: npx tsx src/app/asleep.check.ts

const storage = new Map<string, string>();
const page = { visibilityState: "visible", listeners: new Set<() => void>() };
Object.assign(globalThis, {
  sessionStorage: { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v), removeItem: (k: string) => void storage.delete(k) },
  document: {
    get visibilityState() {
      return page.visibilityState;
    },
    addEventListener: (_: string, f: () => void) => void page.listeners.add(f),
    removeEventListener: (_: string, f: () => void) => void page.listeners.delete(f),
  },
  __rodeoShell: { call: async (_: string, a: { start: number; end: number }) => new Uint8Array(a.end - a.start).buffer, on: () => () => undefined, os: "macos" },
});
const show = (state: "visible" | "hidden"): void => {
  page.visibilityState = state;
  for (const f of [...page.listeners]) f();
};

const { openVwx } = await import("@rodeo.build/vwx");
const { blankDrawing } = await import("@rodeo.build/vwx/blank");
const { keepSource, watchEdits } = await import("./drawingSources.ts");
const { asHandle, fileFor, ShellHandle } = await import("./shellFiles.ts");
const { inWebKitShell } = await import("../platform/shell.ts");
const { fileBehind, fileToWakeFrom, inSight, keepOpenNote, takeOpenNote, whenOutOfSight } = await import("./asleep.ts");

let failed = 0;
const check = (ok: boolean, what: string): void => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed++;
};
const ref = (id: string, name: string) => ({ id, name, size: 20, modified: 1, folder: "/x" });
const blank = () => openVwx(blankDrawing("mm"));
const edit = (s: ReturnType<typeof blank>): void => void s.addObjects(s.doc.layers()[0].id, [{ kind: "line", a: { x: 0, y: 0 }, b: { x: 10, y: 0 } }]);

check(inWebKitShell(), "the Mac app's page is WebKit's");

const own = blank();
const handle = asHandle(new ShellHandle(ref("f1", "a.vwx")));
check(fileToWakeFrom(own, handle)?.id === "f1", "a drawing just opened from its own file can sleep");
check(fileToWakeFrom(own, null) === null, "one with no file can't");
edit(own);
check(fileToWakeFrom(own, handle) === null, "nor one with unsaved changes");
check(fileBehind(own, handle)?.id === "f1", "though its file is still known");
own.markSaved();
check(fileToWakeFrom(own, handle) === null, "nor one edited and saved: its undo steps would go");
own.undo();
check(fileToWakeFrom(own, handle) === null, "nor one with a step undone");

// an Archicad project: not a file Rodeo writes, so no handle, but kept as the drawing's source
const made = blank();
edit(made); // what the import brought in
made.markSaved();
keepSource(made, { name: "b.pla", format: "archicad", role: "opened", blob: await fileFor(ref("f2", "b.pla")) });
watchEdits(made);
check(fileToWakeFrom(made, null)?.id === "f2", "a drawing made from another format's file can sleep on that file");
edit(made);
made.undo();
check(!made.dirty && fileToWakeFrom(made, null) === null, "not once anything was done to it");
const inMemory = blank();
keepSource(inMemory, { name: "c.skp", format: "sketchup", role: "opened", blob: await fileFor(ref("f3", "c.skp")) });
check(fileToWakeFrom(inMemory, null)?.id === "f3", "nor does it matter that the reader took the whole file in memory");
const elsewhere = blank();
keepSource(elsewhere, { name: "d.dxf", format: "dxf", role: "opened", blob: new Blob(["x"]) });
check(fileToWakeFrom(elsewhere, null) === null, "a file that didn't come from the shell can't be opened again");

const drawing = { name: "b.pla", file: ref("f2", "b.pla"), saves: false, dirty: false, untitled: false, backupKey: "k", layerId: "l", layer: "Ground", view: { cx: 1, cy: 2, scale: 3 } };
keepOpenNote({ drawings: [drawing], front: 0, camera3d: null });
const note = takeOpenNote();
check(JSON.stringify(note?.drawings[0]) === JSON.stringify(drawing) && note?.front === 0, "the note comes back as it was kept");
check(takeOpenNote() === null, "once");
keepOpenNote({ drawings: [], front: -1, camera3d: null });
check(takeOpenNote() === null, "nothing open is no note");
storage.set("rodeo.open", "{broken");
check(takeOpenNote() === null, "nor is one that can't be read");

let ran = 0;
whenOutOfSight([{ after: 20, run: () => void ran++ }]);
await new Promise((r) => setTimeout(r, 40));
check(ran === 0, "nothing runs while the window can be seen");
show("hidden");
await new Promise((r) => setTimeout(r, 5));
show("visible");
await new Promise((r) => setTimeout(r, 40));
check(ran === 0, "nor when it was away only a moment");
show("hidden");
let seen = false;
void inSight().then(() => (seen = true));
await new Promise((r) => setTimeout(r, 40));
check(ran === 1 && !seen, "away long enough, it runs once");
show("visible");
await Promise.resolve();
check(seen, "and what waits for the window goes on when it is back");

// as the editor is built: the minifier once took out the buffers that make WebKit collect, being asked for and never used
const { build } = await import("vite");
const entry = "\0asleep-entry";
const built = await build({
  configFile: false,
  logLevel: "silent",
  build: { write: false, target: "es2022", rollupOptions: { input: entry } },
  plugins: [
    {
      name: "entry",
      resolveId: (id: string) => (id === entry ? id : null),
      load: (id: string) => (id === entry ? `import { giveBackMemory } from ${JSON.stringify(new URL("./asleep.ts", import.meta.url).pathname)};\nvoid giveBackMemory([]);` : null),
    },
  ],
});
const code = [built].flat().flatMap((b) => ("output" in b ? b.output : [])).map((o) => ("code" in o ? o.code : "")).join("\n");
check(code.includes("visibilityState") && /new ArrayBuffer\(/.test(code), "the built page still asks for the room that makes WebKit collect");

console.log(failed ? `${failed} failed` : "all asleep checks passed");
process.exit(failed ? 1 : 0);

export {};
