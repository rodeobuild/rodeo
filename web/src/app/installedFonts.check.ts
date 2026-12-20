// Node check of installedFonts.ts: the family names merge in order without repeats, a read list is kept
// in localStorage and read back in a later visit, the offer shows only where the browser can list fonts
// and until they are read, and a refused read changes nothing. Run from web/:
//   npx tsx src/app/installedFonts.check.ts
// A fake window and localStorage stand in for the browser (no fonts are read from this machine).

import assert from "node:assert/strict";

const store = new Map<string, string>();
const fakeStorage = {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => void store.set(k, v),
};
Object.assign(globalThis, { localStorage: fakeStorage });

// a first visit with nothing kept and no browser list: the offer does not show
assert.equal(typeof (globalThis as { window?: unknown }).window, "undefined");
const first = await import("./installedFonts.ts");
assert.deepEqual([...first.installedFamilies()], []);
assert.equal(first.canListInstalledFonts(), false);
assert.equal(first.installedFontsOffered(), false);
assert.equal(await first.readInstalledFonts(), 0);

// a browser that can list fonts, the user allows it: families come back sorted and once each
let refuse = false;
const listed = [{ family: "Zapf" }, { family: "Avenir " }, { family: "Avenir" }, { family: "" }, { family: "Inter" }];
Object.assign(globalThis, {
  window: {
    queryLocalFonts: async () => {
      if (refuse) throw new DOMException("denied", "NotAllowedError");
      return listed;
    },
  },
});
const { mergeFamilies } = first;
assert.deepEqual(mergeFamilies(["Inter", "Arial"], ["Arial", " Georgia ", "", "Inter"]), ["Inter", "Arial", "Georgia"]);

// the module read its families at import, before the window existed: a fresh import sees the browser
const fresh = (await import("./installedFonts.ts?visit=2" as string)) as typeof first;
assert.equal(fresh.canListInstalledFonts(), true);
assert.equal(fresh.installedFontsOffered(), true);
refuse = true;
assert.equal(await fresh.readInstalledFonts(), 0, "a refused read reads nothing");
assert.equal(fresh.installedFontsOffered(), true, "and the offer stays");
refuse = false;
assert.equal(await fresh.readInstalledFonts(), 3, "allowed: three families (blank and repeated names dropped)");
assert.deepEqual([...fresh.installedFamilies()], ["Avenir", "Inter", "Zapf"]);
assert.equal(fresh.installedFontsOffered(), false, "read once: the offer goes");
assert.deepEqual(JSON.parse(store.get("rodeo.installedFonts") ?? "null"), ["Avenir", "Inter", "Zapf"]);

// a later visit reads the kept list back, with no browser call
const later = (await import("./installedFonts.ts?visit=3" as string)) as typeof first;
assert.deepEqual([...later.installedFamilies()], ["Avenir", "Inter", "Zapf"]);
assert.equal(later.installedFontsOffered(), false);

console.log("installedFonts: all checks passed");
