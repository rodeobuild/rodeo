// Checks, from web/: `npx tsx src/app/freshAsset.check.ts`
// A file of the build whose stored copy is broken is fetched afresh: by the page once it fails to load, and by the
// service worker (public/sw.js) before the page sees a failure.

import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { refetchAsset } from "./freshAsset.ts";

let failed = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failed++;
}

const HERE = "https://app.example/";
const PART = `${HERE}assets/part-12345678.js`;

/** Cache Storage in memory; `cut` makes put refuse a body, as a browser does with one cut off on its way */
function storage(cut: { on: boolean }) {
  const all = new Map<string, Map<string, unknown>>();
  const key = (r: string | Request): string => (typeof r === "string" ? r : r.url);
  return {
    all,
    keys: async () => [...all.keys()],
    delete: async (n: string) => all.delete(n),
    open: async (n: string) => {
      const m = all.get(n) ?? new Map<string, unknown>();
      all.set(n, m);
      return {
        match: async (r: string | Request) => m.get(key(r)),
        delete: async (r: string | Request) => m.delete(key(r)),
        put: async (r: string | Request, v: unknown) => {
          if (cut.on) {
            cut.on = false;
            throw new TypeError("cut off");
          }
          m.set(key(r), v);
        },
        addAll: async () => undefined,
      };
    },
  };
}

// ---- the page
{
  const store = storage({ on: false });
  await (await store.open("openvwx-assets-old")).put(PART, "broken");
  await (await store.open("openvwx-shell-old")).put(PART, "shell");
  const calls: string[] = [];
  Object.assign(globalThis, {
    caches: store,
    fetch: async (u: string, o: RequestInit) => {
      calls.push(`${u} ${o.cache}`);
      return new Response("whole");
    },
  });
  check(await refetchAsset("/assets/part-12345678.js", HERE), "a file that would not load is fetched again");
  check(calls.join() === `${PART} reload`, "from the server, not the browser's own copy");
  check(!store.all.get("openvwx-assets-old")!.has(PART), "and the service worker's copy is dropped");
  check(store.all.get("openvwx-shell-old")!.has(PART), "the shell's cache is left alone");
  check(!(await refetchAsset(PART, HERE)) && calls.length === 1, "once per file");
  check(!(await refetchAsset("https://elsewhere.example/assets/x-12345678.js", HERE)), "not another site's file");
  check(!(await refetchAsset(`${HERE}api/me`, HERE)) && calls.length === 1, "nor anything outside /assets/");
}

// ---- the service worker
async function worker(fetcher: (r: Request | string, o?: RequestInit) => Promise<unknown>, cut = false, stored?: unknown) {
  const handlers = new Map<string, (e: unknown) => void>();
  const store = storage({ on: cut });
  const self = {
    location: { href: `${HERE}sw.js?v=main-1`, origin: new URL(HERE).origin },
    registration: { scope: HERE },
    addEventListener: (n: string, f: (e: unknown) => void) => handlers.set(n, f),
  };
  runInNewContext(readFileSync(new URL("../../public/sw.js", import.meta.url), "utf8"), { self, URL, WritableStream, caches: store, fetch: fetcher });
  if (stored) await (await store.open("openvwx-assets-main-1")).put(PART, stored);
  let answer: Promise<unknown> | undefined;
  const waits: Promise<unknown>[] = [];
  handlers.get("fetch")!({ request: { method: "GET", url: PART, mode: "cors" }, respondWith: (p: Promise<unknown>) => (answer = p), waitUntil: (p: Promise<unknown>) => waits.push(p) });
  const got = await answer!.catch((e: Error) => e);
  let over = false;
  const end = Promise.all(waits).then(() => (over = true));
  await new Promise((r) => setTimeout(r, 5));
  return { got, kept: store.all.get("openvwx-assets-main-1")?.get(PART), over: () => over, end };
}
const reply = (body: string) => ({ ok: true, type: "basic", body, clone: () => ({ body }) });
{
  const calls: (string | undefined)[] = [];
  const { got, kept } = await worker(async (_r, o) => {
    calls.push(o?.cache);
    if (!o?.cache) throw new TypeError("Load failed");
    return reply("whole");
  });
  check((got as { body?: string }).body === "whole", "the worker answers with a new copy when the stored one won't load");
  check(calls.join() === ",reload", "asked for past the browser's own copies");
  check((kept as { body?: string } | undefined)?.body === "whole", "and keeps it");
}
{
  const { got } = await worker(async () => {
    throw new TypeError("offline");
  });
  check(got instanceof Error || (got as Error)?.message === "offline", "offline, the failure reaches the page");
}
{
  const { kept } = await worker(async (_r, o) => reply(o?.cache ? "whole" : "cut"), true);
  check((kept as { body?: string } | undefined)?.body === "whole", "a copy cut off on its way is replaced for next time");
}
{
  let n = 0;
  await worker(async () => (n++, reply("whole")));
  check(n === 1, "a file that loads is fetched once");
}

{
  // Safari stops a worker that has answered, with the file still on its way (scripts/sw-check runs that in WebKit)
  let finish = (): void => undefined;
  const body = new ReadableStream({
    start(c) {
      c.enqueue(new Uint8Array(4));
      finish = () => c.close();
    },
  });
  const { got, over, end } = await worker(async () => reply("unused"), false, new Response(body));
  check(got instanceof Response && !over(), "the worker stays until a stored file has gone through whole");
  finish();
  await end;
  check(over(), "and no longer");
}

console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
