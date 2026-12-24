// Checks what becomes of the files the desktop app is handed: opened from outside (a double click in the Finder, Open
// With), each is a drawing of its own, whatever is open; dropped on the window, each comes into the drawing there. And
// that every drawing keeps its link to its file: without it a drawing can't sleep while the window is away, and isn't
// there after a restart (src/app/asleep.ts).
//
//   node scripts/shell-check/opens.cjs [a.pln b.dwg …]
//
// from web/, against a dev editor at EDITOR (default http://localhost:5398). It uses the guide's own small files
// (docs/learn/files) through a stand-in shell; files named on the command line (projects, DWGs) are opened as well, one
// after another and all together. About a minute; exits 1 when something is wrong. ONLY=word runs the checks named so.

const { execSync } = require("node:child_process");
const { closeSync, copyFileSync, mkdtempSync, openSync, readFileSync, readSync, rmSync, statSync, writeFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { tmpdir } = require("node:os");
const { basename, join, resolve } = require("node:path");

const EDITOR = process.env.EDITOR || "http://localhost:5398";
const AT_ONCE = 5;
const { chromium } = createRequire(join(execSync("npm root -g", { encoding: "utf8" }).trim(), "x.js"))("playwright");

const GUIDE = resolve(__dirname, "../../../docs/learn/files");
const made = mkdtempSync(join(tmpdir(), "rodeo-opens-"));
const make = (name, text) => (writeFileSync(join(made, name), text), join(made, name));
const copy = (from, name) => (copyFileSync(join(GUIDE, from), join(made, name)), join(made, name));
const pairs = (...list) => list.map((v) => `${v}\n`).join("");

const given = process.argv.slice(2).map((p) => resolve(p));
const FILES = {
  rhino: join(GUIDE, "small-shed.3dm"),
  skp: join(GUIDE, "garden-shed.skp"),
  dxf: join(GUIDE, "small-shed.dxf"),
  ifc: join(GUIDE, "small-building.ifc"),
  // a format Rodeo reads and doesn't write, so the drawing has no file to save to
  emf: join(GUIDE, "shapes-export.emf"),
  vwx: copy("room-template.sta", "room.vwx"),
  obj: make("shed.obj", `mtllib shed.mtl\nusemtl wall\n${readFileSync(join(GUIDE, "small-shed.obj"), "utf8")}`),
  mtl: make("shed.mtl", "newmtl wall\nKd 0.8 0.2 0.2\nmap_Kd brick.png\n"),
  brick: copy("logo.png", "brick.png"),
  logo: copy("logo.png", "logo.png"),
  photo: copy("shapes-export.png", "photo.png"),
  // a drawing that shows logo.png
  plan: make(
    "plan.dxf",
    pairs(0, "SECTION", 2, "HEADER", 9, "$ACADVER", 1, "AC1015", 9, "$INSUNITS", 70, 4, 0, "ENDSEC", 0, "SECTION", 2, "ENTITIES") +
      pairs(0, "LINE", 5, "20", 8, "0", 10, 0, 20, 0, 11, 1000, 21, 0) +
      pairs(0, "IMAGE", 5, "21", 8, "0", 10, 0, 20, 0, 30, 0, 11, 10, 21, 0, 31, 0, 12, 0, 22, 10, 32, 0, 13, 64, 23, 64, 340, "30", 70, 7) +
      pairs(0, "ENDSEC", 0, "SECTION", 2, "OBJECTS", 0, "IMAGEDEF", 5, "30", 1, "C:\\work\\logo.png", 10, 64, 20, 64, 0, "ENDSEC", 0, "EOF"),
  ),
  gone: make("gone.skp", "x"),
  slow: copy("room-template.sta", "slow.vwx"),
  ...Object.fromEntries(given.map((p, i) => [`given${i}`, p])),
};
const REFS = Object.fromEntries(
  Object.entries(FILES).map(([key, path]) => {
    const s = statSync(path);
    return [key, { id: key, name: basename(path), size: s.size, modified: Math.round(s.mtimeMs), folder: "/" }];
  }),
);
const read = ({ id, start, end }) => {
  const f = openSync(FILES[id], "r");
  const bytes = Buffer.alloc(end - start);
  readSync(f, bytes, 0, bytes.length, start);
  closeSync(f);
  return bytes;
};

/** An editor with a stand-in shell, that `pending` files were handed to before it was ready. */
async function editor(browser, pending = []) {
  const page = await browser.newPage();
  await page.routeWebSocket(/.*/, () => {});
  await page.route("**/__shell/file_read?*", async (route) => {
    const args = JSON.parse(new URL(route.request().url()).searchParams.get("a"));
    if (args.id === "slow") await new Promise((r) => setTimeout(r, 4000));
    return args.id === "gone" ? route.abort() : route.fulfill({ body: read(args) });
  });
  await page.addInitScript(
    ({ known, waiting }) => {
      window.__rodeoTest = true;
      const heard = {};
      const answers = {
        shell_info: { shell: "check", version: "9.9.9", os: "macos", arch: "arm64", updates: false },
        page_stopped: false,
        pending_take: waiting,
        recent_list: [],
        kept_list: [],
        auth_state: { server: "https://rodeo.invalid", signedIn: false },
      };
      window.__rodeoShell = {
        os: "macos",
        server: "https://rodeo.invalid",
        on: (event, fn) => ((heard[event] ??= []).push(fn), () => {}),
        call: async (command, args) => {
          if (command === "file_read") return (await fetch(`/__shell/file_read?a=${encodeURIComponent(JSON.stringify(args))}`)).arrayBuffer();
          if (command === "file_stat") return known.find((r) => r.id === args.id);
          if (command === "kept_write_begin") throw new Error("nothing is kept in this check");
          return answers[command] ?? null;
        },
      };
      window.__hand = (list) => (heard.open ?? []).forEach((fn) => fn(list));
    },
    { known: Object.values(REFS), waiting: pending.map((k) => REFS[k]) },
  );
  await page.goto(EDITOR, { waitUntil: "load" });
  if (!pending.length) await page.waitForSelector("#welcome-new", { timeout: 90000 });
  await page.waitForFunction(() => window.__rodeoApp && sessionStorage.getItem("rodeo.open"), null, { timeout: 90000 });
  // the note the page keeps every few seconds of what is open (asleep.ts, keepOpenNote)
  const noted = () => page.evaluate(() => JSON.parse(sessionStorage.getItem("rodeo.open") ?? "{}").drawings ?? []);
  const objects = () => page.evaluate(() => window.__rodeoApp.store.session?.doc.layers().reduce((n, l) => n + window.__rodeoApp.store.session.doc.objects(l.id).length, 0) ?? 0);
  const front = () => page.evaluate(() => window.__rodeoApp.store.fileName);
  return {
    page,
    noted,
    objects,
    front,
    open: (...keys) => page.evaluate((r) => window.__hand(r), keys.map((k) => REFS[k])),
    drop: (...keys) => page.evaluate((r) => window.__hand(r), keys.map((k) => ({ ...REFS[k], dropped: true }))),
    /** a new drawing, in front and empty */
    fresh: async () => {
      await page.click("#welcome-new");
      await page.waitForFunction(() => window.__rodeoApp.store.session !== null, null, { timeout: 30000 });
    },
    /** what is open once it has stayed the same for a while: "name" or "name→file", in tab order */
    settled: async (quiet = 9000, limit = 60000) => {
      let was = "";
      let since = Date.now();
      for (const began = Date.now(); Date.now() - began < limit; await page.waitForTimeout(400)) {
        // a format that says nothing of its units or scale asks, as with File > Open
        const asks = page.getByRole("button", { name: "Import", exact: true });
        if (await asks.isVisible()) await asks.click();
        const now = JSON.stringify([await noted(), await objects()]);
        if (now !== was) [was, since] = [now, Date.now()];
        if (Date.now() - since >= quiet) break;
      }
      return (await noted()).map((d) => (d.file ? `${d.name}→${d.file.id}` : d.name));
    },
  };
}

let failed = 0;
const say = (what, ok, saw) => {
  if (!ok) failed++;
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: ${saw}`}`);
};
const same = (what, got, want) => say(what, JSON.stringify(got) === JSON.stringify(want), JSON.stringify(got));
const known = (...keys) => keys.map((k) => `${REFS[k].name}→${k}`);

const CHECKS = {
  "three opened together, nothing open": async (b, what) => {
    const e = await editor(b);
    await e.open("rhino", "skp", "dxf");
    same(what, await e.settled(), known("rhino", "skp", "dxf"));
    const notes = await e.noted();
    same(`${what}: Save goes back to each, and none has a change`, notes.map((d) => [d.saves, d.dirty]), [[true, false], [true, false], [true, false]]);
  },
  "opened over a drawing": async (b, what) => {
    const e = await editor(b);
    await e.fresh();
    const untitled = await e.front();
    await e.open("rhino");
    same(`${what}: one`, await e.settled(5000), [untitled, ...known("rhino")]);
    await e.open("dxf", "vwx", "ifc");
    same(`${what}: three`, await e.settled(), [untitled, ...known("rhino", "dxf", "vwx", "ifc")]);
    same(`${what}: which nothing came into`, (await e.noted())[0]?.dirty, false);
  },
  "dropped on a drawing": async (b, what) => {
    const e = await editor(b);
    await e.fresh();
    const untitled = await e.front();
    await e.drop("dxf");
    same(`${what}: one comes into it`, await e.settled(5000), [untitled]);
    const one = await e.objects();
    say(`${what}: with its objects`, one > 0, one);
    await e.drop("vwx", "dxf", "skp");
    same(`${what}: a Vectorworks file among three opens by itself`, await e.settled(), [untitled, ...known("vwx")]);
    await e.page.locator(".doc-tab", { hasText: untitled.replace(/\.\w+$/, "") }).click();
    await e.page.waitForFunction((name) => window.__rodeoApp.store.fileName === name, untitled, { timeout: 15000 }).catch(() => {});
    const three = await e.objects();
    say(`${what}: and the other two come in`, (await e.front()) === untitled && three > one * 2, `${one} then ${three} objects in ${await e.front()}`);
  },
  "dropped with nothing open": async (b, what) => {
    const e = await editor(b);
    await e.drop("dxf", "skp");
    same(what, await e.settled(), known("dxf", "skp"));
  },
  "an OBJ with its materials and picture": async (b, what) => {
    const e = await editor(b);
    await e.open("brick", "mtl", "obj");
    same(what, await e.settled(), known("obj"));
  },
  "a DXF with the picture it shows, and one it doesn't": async (b, what) => {
    const e = await editor(b);
    await e.open("logo", "photo", "plan");
    same(what, (await e.settled()).map((d) => d.replace(/\.\w+(→.*)?$/, "")), ["plan", "photo"]);
  },
  "opened while another is opening": async (b, what) => {
    const e = await editor(b);
    await e.open("ifc");
    await e.open("vwx");
    await e.page.waitForTimeout(150);
    await e.open("rhino");
    same(what, await e.settled(), known("ifc", "vwx", "rhino"));
  },
  "opened again": async (b, what) => {
    const e = await editor(b);
    await e.open("rhino", "emf");
    await e.settled(5000);
    await e.open("rhino");
    await e.settled(5000);
    same(`${what}: its tab comes forward`, await e.front(), REFS.rhino.name);
    await e.open("emf");
    same(`${what}: also one Rodeo doesn't write`, await e.settled(5000), known("rhino", "emf"));
    same(`${what}: whose tab comes forward`, await e.front(), REFS.emf.name);
  },
  "opened after it was dropped on a drawing": async (b, what) => {
    const e = await editor(b);
    await e.fresh();
    await e.drop("rhino");
    await e.settled(5000);
    await e.open("rhino");
    same(what, [(await e.settled(5000)).length, await e.front()], [2, REFS.rhino.name]);
  },
  "one that can't be read": async (b, what) => {
    const e = await editor(b);
    await e.open("rhino", "gone", "dxf");
    same(`${what} leaves the rest`, await e.settled(), known("rhino", "dxf"));
  },
  "one cancelled as it opens": async (b, what) => {
    const e = await editor(b);
    await e.open("slow", "dxf");
    await e.page.click(".loading-cancel");
    await e.open("skp");
    same(`${what} leaves the rest`, await e.settled(), known("dxf", "skp"));
  },
  "handed over before the page was ready": async (b, what) => {
    const e = await editor(b, ["skp", "dxf"]);
    same(what, await e.settled(), known("skp", "dxf"));
  },
};
if (given.length) {
  const keys = given.map((_, i) => `given${i}`);
  // (a big project takes a while; its tab is there before its file is read in)
  CHECKS["your files, one after another"] = async (b, what) => {
    const e = await editor(b);
    for (const k of keys) {
      await e.open(k);
      await e.settled(9000, 240000);
    }
    same(what, await e.settled(9000, 240000), known(...keys));
    await e.open(keys[0]);
    same(`${what}: the first again`, [(await e.settled(9000, 240000)).length, await e.front()], [keys.length, REFS[keys[0]].name]);
  };
  CHECKS["your files, together over a drawing"] = async (b, what) => {
    const e = await editor(b);
    await e.fresh();
    const untitled = await e.front();
    await e.open(...keys);
    same(what, await e.settled(20000, 240000), [untitled, ...known(...keys)]);
  };
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const queue = Object.entries(CHECKS).filter(([name]) => name.includes(process.env.ONLY ?? ""));
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const [what, run] = next;
        const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
        await run(context, what).catch((err) => say(what, false, err.message.split("\n")[0]));
        await context.close();
      }
    }),
  );
  await browser.close();
  rmSync(made, { recursive: true });
  console.log(failed ? `${failed} failed` : "all opens checks passed");
  process.exit(failed ? 1 : 0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
