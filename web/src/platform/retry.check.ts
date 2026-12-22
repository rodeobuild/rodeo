// Checks how api.ts carries a call through a proxy that fails for a few seconds in a deploy: 502, 504,
// a page of HTML for a 404, a dropped connection, and a stalled upload. The real api.ts runs under Node,
// with fetch and XMLHttpRequest replaced by a fake proxy in front of a fake server that keeps what it is
// sent. Run from web/: node --import tsx src/platform/retry.check.ts
import { ApiError, files, feedback, request, retryTiming, transientFailure } from "./api.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

(globalThis as unknown as { window: unknown }).window = {
  setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms) as unknown as number,
  clearTimeout: (t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>),
};

// ---- the proxy: what a request gets back -----------------------------------------------------

/**
 * How one request is answered. `stored` means the server kept what was sent before the answer was lost.
 * `drop`: the connection drops (no answer). `stall`: the connection never answers or moves.
 */
interface Reply {
  status: number;
  json?: unknown;
  /** a proxy's page (HTML) rather than the server's JSON */
  html?: boolean;
  headers?: Record<string, string>;
  body?: Uint8Array;
  drop?: boolean;
  stall?: boolean;
  /** the server stored the request, but its answer never reached the client */
  lost?: boolean;
}

type Serve = (method: string, path: string, headers: Record<string, string>, body: Uint8Array | null) => Reply;
let serve: Serve = () => ({ status: 500 });
const seen: { method: string; path: string; headers: Record<string, string>; len: number }[] = [];

function answerOf(r: Reply): { status: number; text: string; headers: Record<string, string> } {
  const text = r.html ? "<!DOCTYPE html><html><body>404 page not found</body></html>" : r.json !== undefined ? JSON.stringify(r.json) : "";
  return { status: r.status, text, headers: { "Content-Type": r.html ? "text/html" : "application/json", ...(r.headers ?? {}) } };
}

class FakeXHR {
  status = 0;
  statusText = "";
  responseText = "";
  withCredentials = false;
  upload: { onprogress?: (e: { loaded: number; total: number }) => void } = {};
  onerror?: () => void;
  ontimeout?: () => void;
  onabort?: () => void;
  onload?: () => void;
  private method = "GET";
  private url = "";
  private headers: Record<string, string> = {};
  private cancelled = false;
  open(method: string, url: string): void {
    this.method = method;
    this.url = url;
  }
  setRequestHeader(k: string, v: string): void {
    this.headers[k] = v;
  }
  abort(): void {
    if (this.cancelled) return;
    this.cancelled = true;
    this.onabort?.();
  }
  send(body: unknown): void {
    const bytes = body instanceof Uint8Array ? body : null;
    const path = this.url.replace(/^\/api/, "");
    seen.push({ method: this.method, path, headers: this.headers, len: bytes?.length ?? 0 });
    setTimeout(() => {
      if (this.cancelled) return;
      const r = serve(this.method, path, this.headers, bytes);
      if (r.stall) return; // never answers: the watchdog must cut it off
      if (r.drop) return this.onerror?.();
      if (r.lost) return this.onerror?.();
      const a = answerOf(r);
      this.status = a.status;
      this.statusText = a.status === 200 ? "OK" : "Error";
      this.responseText = a.text;
      this.upload.onprogress?.({ loaded: bytes?.length ?? 0, total: bytes?.length ?? 0 });
      this.onload?.();
    }, 0);
  }
}

(globalThis as unknown as { XMLHttpRequest: unknown }).XMLHttpRequest = FakeXHR;

globalThis.fetch = (async (url: string, init?: RequestInit) => {
  const headers = (init?.headers ?? {}) as Record<string, string>;
  const body = init?.body instanceof Uint8Array ? init.body : null;
  const path = String(url).replace(/^\/api/, "");
  seen.push({ method: init?.method ?? "GET", path, headers, len: body?.length ?? 0 });
  const r = serve(init?.method ?? "GET", path, headers, body);
  if (r.drop || r.lost) throw new TypeError("Failed to fetch");
  if (r.stall) return new Promise<Response>(() => undefined);
  const a = answerOf(r);
  return new Response((r.body ?? a.text) as BodyInit, { status: a.status, headers: a.headers });
}) as typeof fetch;

// the waits are short here
Object.assign(retryTiming, { forMs: 2000, firstWaitMs: 2, maxWaitMs: 10, stallMs: 40 });

// ---- a fake server that keeps what it is sent ------------------------------------------------

interface Store {
  uploads: Map<string, { size: number; total: number; bytes: Uint8Array }>;
  /** the versions stored, by save key, and every version stored */
  versions: { id: string; saveId: string | null; bytes: Uint8Array; base: string | null }[];
  head: string | null;
  /** the report's file, as the server keeps it */
  reportFile: Uint8Array;
  reportTotal: number;
  openCalls: number;
}
const store: Store = { uploads: new Map(), versions: [], head: null, reportFile: new Uint8Array(0), reportTotal: 0, openCalls: 0 };
let nextId = 1;

/** the server's own answer for a save (what api.ts's callers need) */
function saveAnswer(bytes: Uint8Array, saveId: string | null, base: string | null, lose: boolean): Reply {
  const dup = saveId ? store.versions.find((v) => v.saveId === saveId) : undefined;
  if (dup) return { status: 200, json: { file: { id: "f1" }, version: { id: dup.id } }, lost: lose && false };
  if (base !== null && store.head !== base) return { status: 409, json: { error: "A newer version was saved since you opened this drawing.", code: "conflict" } };
  const id = `v${nextId++}`;
  store.versions.push({ id, saveId, bytes, base });
  store.head = id;
  return { status: 200, json: { file: { id: "f1" }, version: { id } }, lost: lose };
}

const DRAWING = Uint8Array.from({ length: 300 }, (_, i) => (i * 7 + 3) & 0xff);
const BIG = Uint8Array.from({ length: 20 * 1024 * 1024 + 777 }, (_, i) => (i * 31 + 5) & 0xff);
const same = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

const hdr = (h: Record<string, string>, k: string): string | undefined => h[k] ?? h[k.toLowerCase()];

// ---- scripts ----------------------------------------------------------------------------------

async function main(): Promise<void> {
  // 1. request(): reads are tried again through a deploy; writes are not
  {
    let n = 0;
    serve = () => (++n <= 2 ? { status: 502, html: true } : { status: 200, json: { ok: true } });
    const got = await request("GET", "/x", undefined, {}, true);
    check(got.status === 200 && n === 3, "a GET answered 502 twice is tried again and gets through");
  }
  {
    let n = 0;
    serve = () => (++n <= 1 ? { status: 503, json: { error: "down" } } : { status: 200, json: {} });
    let threw = false;
    try {
      await request("GET", "/x");
    } catch (e) {
      threw = e instanceof ApiError && e.status === 503;
    }
    check(threw && n === 1, "a GET without the retry option is tried once (callers that poll or must answer fast)");
  }
  {
    let n = 0;
    serve = () => (++n <= 1 ? { status: 503, json: { error: "down" } } : { status: 200, json: {} });
    let threw = false;
    try {
      await request("POST", "/x", { a: 1 });
    } catch {
      threw = true;
    }
    check(threw && n === 1, "a POST is never tried again, even with a 503 (it may have been done)");
  }
  {
    let n = 0;
    serve = () => (++n <= 2 ? { status: 404, html: true } : { status: 200, json: {} });
    await request("GET", "/x", undefined, {}, true);
    check(n === 3, "a 404 that is a proxy's page (not the server's JSON) is tried again");
  }
  {
    let n = 0;
    serve = () => {
      n++;
      return { status: 404, json: { error: "No such drawing", code: "not_found" } };
    };
    let err: unknown = null;
    try {
      await request("GET", "/x", undefined, {}, true);
    } catch (e) {
      err = e;
    }
    check(err instanceof ApiError && err.status === 404 && !err.proxied && n === 1, "a 404 with the server's own JSON is final");
  }
  {
    let n = 0;
    serve = () => (++n, { status: 400, json: { error: "bad" } });
    try {
      await request("GET", "/x", undefined, {}, true);
    } catch {
      // expected
    }
    check(n === 1, "a 400 from the server is not retried");
  }
  {
    let n = 0;
    serve = () => (++n === 1 ? { status: 0, drop: true } : { status: 200, json: {} });
    await request("GET", "/x", undefined, {}, true);
    check(n === 2, "a dropped connection on a read is tried again");
  }
  {
    let n = 0;
    serve = () => (++n, { status: 504, html: true });
    const t0 = Date.now();
    let threw = false;
    try {
      await request("GET", "/x", undefined, {}, true);
    } catch {
      threw = true;
    }
    check(threw && Date.now() - t0 < retryTiming.forMs + 500 && n > 2, "a read that never comes back gives up after the retry time, not at once");
  }
  check(transientFailure(new ApiError("x", 520)) && !transientFailure(new ApiError("x", 409)) && !transientFailure(new Error("x")), "transientFailure: 520 yes, 409 no, plain errors no");

  // 2. opening a cloud drawing: its details, then its bytes, each through a 504 that lasts a few seconds
  store.openCalls = 0;
  serve = (method, path) => {
    if (method === "GET" && path === "/files/f1") return { status: store.openCalls++ < 2 ? 504 : 200, json: { file: { id: "f1", name: "a" }, members: [] } };
    if (method === "GET" && path === "/files/f1/content") {
      if (store.openCalls++ < 0) return { status: 504, html: true };
      return { status: 200, headers: { "X-Version-Id": "v1", "X-Collab-Seq": "0", "Content-Length": String(DRAWING.length) }, body: DRAWING, json: undefined };
    }
    return { status: 404, json: { error: "nope", code: "not_found" } };
  };
  {
    const got = await files.get("f1");
    check(got.file.id === "f1", "opening a drawing: its details come through a 504 that lasts a while");
  }
  {
    // the bytes come as a body: the fake answers 200 with no body, so use the drawing check path directly
    let n = 0;
    serve = (method, path) => {
      if (method === "GET" && path === "/files/f1/content") {
        n++;
        if (n <= 2) return { status: 504, html: true };
        return { status: 200, body: DRAWING, headers: { "X-Version-Id": "v1", "X-Collab-Seq": "0", "Content-Length": String(DRAWING.length) } };
      }
      return { status: 404, json: { error: "nope", code: "not_found" } };
    };
    const got = await files.content("f1");
    check(n === 3 && same(got.bytes, DRAWING) && got.versionId === "v1", "opening a drawing: its bytes are asked for again through two 504s, then come whole");
  }

  // 3. a small save whose answer was lost: stored once, the repeat is answered with its version
  store.versions = [];
  store.head = "v0";
  store.uploads.clear();
  let lostOnce = true;
  serve = (method, path, headers, body) => {
    if (method === "PUT" && path === "/files/f1/content") {
      const saveId = hdr(headers, "X-Save-Id") ?? null;
      const base = hdr(headers, "X-Base-Version") ?? null;
      const lose = lostOnce;
      lostOnce = false;
      const r = saveAnswer(body ?? new Uint8Array(0), saveId, base, lose);
      return lose ? { ...r, lost: true } : r;
    }
    return { status: 404, json: { error: "nope", code: "not_found" } };
  };
  seen.length = 0;
  {
    const out = await files.save("f1", DRAWING, { baseVersion: "v0" });
    const puts = seen.filter((s) => s.method === "PUT");
    check(store.versions.length === 1, "a small save whose answer was lost is stored once");
    check(puts.length === 2 && hdr(puts[0].headers, "X-Save-Id") === hdr(puts[1].headers, "X-Save-Id") && !!hdr(puts[0].headers, "X-Save-Id"), "the repeat carries the same save id");
    check(out.version.id === store.versions[0].id, "the repeat's answer is the version that was stored, with no conflict");
  }

  // 4. a large save: parts through a 504, an HTML 404, and a part stored whose answer was lost; then the call
  store.versions = [];
  store.head = "v9";
  store.uploads.clear();
  let partN = 0;
  let finalN = 0;
  serve = (method, path, headers, body) => {
    if (method === "POST" && path === "/uploads") {
      const id = `u${nextId++}`;
      store.uploads.set(id, { size: 0, total: Number(hdr(headers, "X-Upload-Size")), bytes: new Uint8Array(Number(hdr(headers, "X-Upload-Size"))) });
      return { status: 201, json: { id } };
    }
    const got = /^\/uploads\/(u\d+)$/.exec(path);
    if (method === "GET" && got) {
      const u = store.uploads.get(got[1]);
      return u ? { status: 200, json: { size: u.size, total: u.total } } : { status: 404, json: { error: "expired", code: "upload_expired" } };
    }
    const up = /^\/uploads\/(u\d+)\?offset=(\d+)$/.exec(path);
    if (method === "PUT" && up) {
      const u = store.uploads.get(up[1]);
      const offset = Number(up[2]);
      if (!u) return { status: 404, json: { error: "expired", code: "upload_expired" } };
      partN++;
      if (partN === 2) return { status: 504, html: true }; // a few seconds of deploy
      if (partN === 3) return { status: 404, html: true }; // the proxy's own page
      if (offset !== u.size) return { status: 409, json: { error: `The next part starts at byte ${u.size}`, code: "offset" } };
      u.bytes.set(body ?? new Uint8Array(0), offset);
      u.size += body?.length ?? 0;
      if (partN === 4) return { status: 200, json: { size: u.size, total: u.total }, lost: true }; // stored, answer lost
      return { status: 200, json: { size: u.size, total: u.total } };
    }
    if (method === "PUT" && path === "/files/f1/content") {
      finalN++;
      // the server looks at the save key before it takes the upload (files.ts), so a repeat needs no upload
      const keyed = hdr(headers, "X-Save-Id") ?? null;
      const made = keyed ? store.versions.find((v) => v.saveId === keyed) : undefined;
      if (made) return { status: 200, json: { file: { id: "f1" }, version: { id: made.id } } };
      const id = hdr(headers, "X-Upload-Id") ?? "";
      const u = store.uploads.get(id);
      if (!u) return { status: 404, json: { error: "gone", code: "upload_expired" } };
      const saveId = hdr(headers, "X-Save-Id") ?? null;
      if (finalN === 1) {
        // the call takes the bytes, then the proxy fails
        const r = saveAnswer(u.bytes, saveId, "v9", false);
        store.uploads.delete(id);
        return { ...r, lost: true };
      }
      const r = saveAnswer(u.bytes, saveId, "v9", false);
      store.uploads.delete(id);
      return r;
    }
    return { status: 404, json: { error: "nope", code: "not_found" } };
  };
  seen.length = 0;
  {
    await files.save("f1", BIG, { baseVersion: "v9" });
    check(store.versions.length === 1 && same(store.versions[0].bytes, BIG), "a large save through parts and a lost call is stored once, whole");
    check(finalN === 2 && seen.filter((s) => s.method === "PUT" && s.path === "/files/f1/content").every((s) => !!hdr(s.headers, "X-Save-Id")), "the call is sent again with the same save id");
  }

  // 5. a report's file: a 504, an HTML 404, a stalled part the watchdog cuts off, then a part stored with its answer lost
  store.reportFile = new Uint8Array(0);
  store.reportTotal = BIG.length;
  let rN = 0;
  serve = (method, path, _headers, body) => {
    if (path.split("?")[0] !== "/feedback/r1/file") return { status: 404, json: { error: "nope", code: "not_found" } };
    if (method === "GET") return { status: 200, json: { size: store.reportFile.length, total: store.reportTotal } };
    rN++;
    const offset = Number(/offset=(\d+)/.exec(path)?.[1] ?? -1);
    if (rN === 1) return { status: 504, html: true };
    if (rN === 2) return { status: 404, html: true };
    if (rN === 3) return { stall: true, status: 0 }; // never answers, and nothing is kept
    if (offset !== store.reportFile.length) return { status: 409, json: { error: `The next part starts at byte ${store.reportFile.length}`, code: "offset" } };
    const grown = new Uint8Array(store.reportFile.length + (body?.length ?? 0));
    grown.set(store.reportFile);
    grown.set(body ?? new Uint8Array(0), store.reportFile.length);
    store.reportFile = grown;
    if (rN === 4) return { status: 200, json: { size: store.reportFile.length, total: store.reportTotal }, lost: true };
    return { status: 200, json: { size: store.reportFile.length, total: store.reportTotal } };
  };
  {
    await feedback.file({ id: "r1", token: "t1", fileRefused: null }, BIG);
    check(same(store.reportFile, BIG), "a report's file comes through a 504, an HTML 404, a stall and a lost part, whole");
  }
  // a stalled upload is cut off and sent again: the watchdog fired (the part was sent more than once)
  check(seen.filter((s) => s.method === "PUT" && s.path.startsWith("/feedback/r1/file")).length >= 6, "a stalled part is cut off and sent again");

  // 6. the proxy's own 404 for a report's file is not final: the report card says it can be sent again
  store.reportFile = new Uint8Array(0);
  let hN = 0;
  serve = (method, path) => {
    if (path.split("?")[0] !== "/feedback/r2/file" || method !== "PUT") return method === "GET" ? { status: 200, json: { size: 0, total: 3 } } : { status: 404, json: {} };
    hN++;
    return hN <= 3 ? { status: 404, html: true } : { status: 200, json: { size: 3, total: 3 } };
  };
  {
    await feedback.file({ id: "r2", token: "t2", fileRefused: null }, new Uint8Array([1, 2, 3]));
    check(hN === 4, "a file part answered by the proxy's 404 is sent again");
  }

  console.log(failures === 0 ? "\nall checks passed" : `\n${failures} check(s) failed`);
  if (failures > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
