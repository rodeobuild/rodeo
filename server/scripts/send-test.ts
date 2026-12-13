// Tests for Send a file (server/src/send.ts, sendPages.ts): node scripts/send-test.ts
// A real server on a loopback port with its own data folder, started three times: with small limits
// (most checks), again on the same folder so the start-up sweep finds an expired send, and with
// SEND=off and SEND_GUESTS=off. People sign in through the email links the development server prints.
// Setup that later checks depend on runs in plain code (if it fails, the run stops); each check is one
// named line, ok or FAIL.

import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fillSiteChrome } from "../../web/src/site/chrome.ts";

const PORT = Number(process.env.SEND_TEST_PORT ?? 8821);
const BASE = `http://localhost:${PORT}`;
const data = mkdtempSync(join(tmpdir(), "rodeo-send-"));
const webDist = mkdtempSync(join(tmpdir(), "rodeo-send-web-"));
// the page template as a visitor gets it: the shared header and footer filled in
writeFileSync(join(webDist, "send.html"), fillSiteChrome(readFileSync(join(import.meta.dirname, "../../web/send.html"), "utf8")));
let log = "";
let server: ChildProcess | null = null;

const CHROME_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("picture bytes for a test")]);
const MB = 1024 * 1024;

/** The limits the first run starts with (small, so the checks stay small). */
const LIMITS: NodeJS.ProcessEnv = {
  SEND_GUEST_BYTES: String(2 * MB),
  SEND_GUEST_PER_DAY: "2",
  SEND_GUEST_DAYS: "7",
  SEND_FREE_BYTES: String(4 * MB),
  SEND_FREE_PER_DAY: "3",
  SEND_FREE_DAYS: "30",
  SEND_SUPPORTER_BYTES: String(8 * MB),
  SEND_SUPPORTER_PER_DAY: "10",
  SEND_FILES_MAX: String(7 * MB),
  MAX_UPLOAD_BYTES: String(8 * MB),
};

/** Starts the server on the data folder with the environment given. */
async function startServer(extra: NodeJS.ProcessEnv): Promise<void> {
  log = "";
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: "development",
    PORT: String(PORT),
    DATA_DIR: data,
    PUBLIC_URL: BASE,
    ADMIN_EMAILS: "admin@example.com",
    CLIENT_IP_HEADER: "x-test-ip",
    WEB_DIST: webDist,
    ...LIMITS,
    ...extra,
  };
  delete env.WEB_DEV_URL;
  delete env.APP_URL;
  delete env.RODEO_SERVER;
  server = spawn(process.execPath, ["src/index.ts"], { cwd: join(import.meta.dirname, ".."), env, stdio: ["ignore", "pipe", "pipe"] });
  server.stdout?.on("data", (d: Buffer) => (log += d.toString()));
  server.stderr?.on("data", (d: Buffer) => (log += d.toString()));
  await until(() => log.includes("listening"), "the server");
}

async function stopServer(): Promise<void> {
  if (!server) return;
  const done = new Promise<void>((resolve) => server?.once("exit", () => resolve()));
  server.kill("SIGINT");
  await done;
  server = null;
}

/** Someone: a session cookie, and the address the server sees their calls from. */
interface Who {
  readonly cookie: string;
  readonly ip: string;
}

/** One request as `who` (a guest when null). Bytes go as they are; anything else as JSON. */
async function call(who: Who | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> {
  const bytes = Buffer.isBuffer(body);
  return fetch(`${BASE}${path}`, {
    method,
    body: body === undefined ? undefined : bytes ? new Uint8Array(body) : JSON.stringify(body),
    headers: {
      "X-Requested-With": "openvwx",
      "User-Agent": CHROME_MAC,
      ...(body === undefined ? {} : { "Content-Type": bytes ? "application/octet-stream" : "application/json" }),
      ...(who?.cookie ? { Cookie: who.cookie } : {}),
      ...(who ? { "x-test-ip": who.ip } : {}),
      ...headers,
    },
    redirect: "manual",
  });
}

/** One request, with its status, its JSON body (empty when not JSON) and its raw text. */
interface Answer {
  readonly status: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly data: any;
  readonly raw: string;
  readonly headers: Headers;
}

async function answer(who: Who | null, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Answer> {
  const res = await call(who, method, path, body, headers);
  const raw = await res.text();
  let data: unknown = {};
  try {
    data = JSON.parse(raw);
  } catch {
    // not JSON
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: res.status, data: data as any, raw, headers: res.headers };
}

async function until(check: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 150; i++) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`timed out waiting for ${what}\n${log}`);
}

/** Signs `email` in through the email link the server logs, from `ip`. */
async function signIn(email: string, ip: string): Promise<Who> {
  const before = log.length;
  const sent = await call({ cookie: "", ip }, "POST", "/api/auth/email", { email });
  assert.equal(sent.status, 200);
  await until(() => /callback\?token=[\w-]+/.test(log.slice(before)), `${email}'s sign-in link`);
  const link = /(\/api\/auth\/email\/callback\?token=[\w-]+)/.exec(log.slice(before))![1];
  const res = await call({ cookie: "", ip }, "GET", link);
  assert.equal(res.status, 302);
  return { cookie: (res.headers.get("set-cookie") ?? "").split(";")[0], ip };
}

/** The database, read or changed directly (the test's own setup). */
function db(): DatabaseSync {
  return new DatabaseSync(join(data, "openvwx.db"));
}

const sha = (b: Uint8Array): string => createHash("sha256").update(b).digest("hex");

/** The bytes of a drawing-like file of `size` bytes, with a recognisable pattern. */
function fileBytes(size: number, tag: string): Buffer {
  const out = Buffer.alloc(size);
  for (let i = 0; i < size; i++) out[i] = (i * 31 + tag.charCodeAt(i % tag.length)) & 0xff;
  return out;
}

/** Sends a file in two parts: the upload, its parts, then the finish. Answers with the finish's answer. */
async function sendFile(who: Who | null, name: string, bytes: Buffer, finish: Record<string, unknown> = {}): Promise<Answer> {
  const start = await answer(who, "POST", "/api/send/uploads", { name, size: bytes.length, purpose: "file" });
  if (start.status !== 201) return start;
  const id = start.data.id as string;
  const half = Math.floor(bytes.length / 2);
  const first = await answer(who, "PUT", `/api/send/uploads/${id}?offset=0`, bytes.subarray(0, half));
  assert.equal(first.status, 200, `first part: ${first.raw}`);
  const second = await answer(who, "PUT", `/api/send/uploads/${id}?offset=${half}`, bytes.subarray(half));
  assert.equal(second.status, 200, `second part: ${second.raw}`);
  return answer(who, "POST", `/api/send/uploads/${id}/finish`, finish);
}

/** A picture (poster or logo): its upload and finish, answered with the upload's answer. */
async function sendPicture(who: Who | null, purpose: "poster" | "logo", bytes: Buffer): Promise<Answer> {
  const start = await answer(who, "POST", "/api/send/uploads", { name: `${purpose}.png`, size: bytes.length, purpose });
  if (start.status !== 201) return start;
  const put = await answer(who, "PUT", `/api/send/uploads/${start.data.id}?offset=0`, bytes);
  assert.equal(put.status, 200, `picture part: ${put.raw}`);
  return { ...put, data: { id: start.data.id as string } };
}

let failures = 0;
async function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (e) {
    failures++;
    console.log(`FAIL ${name}\n     ${e instanceof Error ? e.message : String(e)}`);
  }
}

// the people and the files the first run uses
const GUEST_A = { cookie: "", ip: "10.9.1.1" };
const GUEST_B = { cookie: "", ip: "10.9.1.2" };
const GUEST_C = { cookie: "", ip: "10.9.1.3" };
const FILE = fileBytes(MB, "pangolin-drawing");
const SMALL = fileBytes(64 * 1024, "axolotl");

try {
  // ================================================================================================
  // run 1: the limits as the environment sets them
  // ================================================================================================
  await startServer({});

  const ann = await signIn("ann@example.com", "10.9.2.1");
  const ben = await signIn("ben@example.com", "10.9.2.2");
  // ben is on Rodeo Plus: the supporter date set in the database
  const setup = db();
  setup.prepare("UPDATE users SET supporter_until = ? WHERE email = ?").run(new Date(Date.now() + 30 * 86400_000).toISOString(), "ben@example.com");
  setup.close();

  // ---- a guest's send, and what comes back --------------------------------------------------
  let guestToken = "";
  let guestKey = "";
  await check("a guest sends a file: a token of 22+ characters and a manage key", async () => {
    const r = await sendFile(GUEST_A, "house.dwg", FILE);
    assert.equal(r.status, 201, r.raw);
    guestToken = r.data.send.token;
    guestKey = r.data.manageKey;
    assert.ok(guestToken.length >= 22 && /^[A-Za-z0-9_-]+$/.test(guestToken));
    assert.ok(guestKey.length >= 32);
    assert.equal(r.data.send.name, "house.dwg");
    assert.equal(r.data.send.size, MB);
  });

  await check("the facts of a send: name, size, kind, dates and no secret", async () => {
    const r = await answer(null, "GET", `/api/send/${guestToken}`);
    assert.equal(r.status, 200);
    assert.equal(r.data.name, "house.dwg");
    assert.equal(r.data.kind, "dwg");
    assert.equal(r.data.password, false);
    assert.ok(!("manage_hash" in r.data) && !("manageKey" in r.data), "no secret in the facts");
    assert.ok(Date.parse(r.data.expiresAt) > Date.now() + 6 * 86400_000, "kept about seven days");
  });

  await check("the bytes that come back equal the bytes sent, with the download headers", async () => {
    const res = await call(null, "GET", `/api/send/${guestToken}/content`);
    assert.equal(res.status, 200);
    const got = Buffer.from(await res.arrayBuffer());
    assert.equal(sha(got), sha(FILE), "same bytes");
    assert.equal(res.headers.get("content-type"), "application/octet-stream");
    assert.match(res.headers.get("content-disposition") ?? "", /^attachment; filename="house\.dwg"/);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(res.headers.get("content-length"), String(MB));
  });

  await check("a part sent at the wrong offset answers 409, and the next part's offset is said", async () => {
    const start = await answer(GUEST_A, "POST", "/api/send/uploads", { name: "wrong.dxf", size: 1000, purpose: "file" });
    assert.equal(start.status, 201);
    const bad = await answer(GUEST_A, "PUT", `/api/send/uploads/${start.data.id}?offset=5`, Buffer.alloc(10));
    assert.equal(bad.status, 409);
    assert.match(bad.data.error, /starts at byte 0/);
    await answer(GUEST_A, "DELETE", `/api/send/uploads/${start.data.id}`);
  });

  await check("a finish before every part has arrived answers 400 with how much is there", async () => {
    const start = await answer(GUEST_C, "POST", "/api/send/uploads", { name: "part.dxf", size: 1000, purpose: "file" });
    const put = await answer(GUEST_C, "PUT", `/api/send/uploads/${start.data.id}?offset=0`, Buffer.alloc(400));
    assert.equal(put.status, 200);
    const fin = await answer(GUEST_C, "POST", `/api/send/uploads/${start.data.id}/finish`, {});
    assert.equal(fin.status, 400);
    assert.match(fin.data.error, /Only .* of .* has arrived/);
    await answer(GUEST_C, "DELETE", `/api/send/uploads/${start.data.id}`);
  });

  await check("a kind Rodeo does not open is refused before anything is sent", async () => {
    const r = await answer(GUEST_B, "POST", "/api/send/uploads", { name: "virus.exe", size: 100, purpose: "file" });
    assert.equal(r.status, 400);
    assert.equal(r.data.code, "kind");
  });

  await check("a name is cleaned to its last part: the folders go", async () => {
    const r = await sendFile(GUEST_B, "../../secret/plan.dxf", SMALL);
    assert.equal(r.status, 201, r.raw);
    assert.equal(r.data.send.name, "plan.dxf");
    await answer(GUEST_B, "DELETE", `/api/send/${r.data.send.token}`, undefined, { "X-Send-Key": r.data.manageKey });
  });

  await check("a guest's file over the guest limit answers 413 naming the limit", async () => {
    const r = await answer(GUEST_B, "POST", "/api/send/uploads", { name: "big.dwg", size: 3 * MB, purpose: "file" });
    assert.equal(r.status, 413);
    assert.equal(r.data.code, "too_large");
    assert.match(r.data.error, /up to 2 MB/);
  });

  await check("a guest's second send in a day goes; the third answers 429", async () => {
    // GUEST_A has made one today: a second goes, a third is refused
    const second = await sendFile(GUEST_A, "second.dxf", SMALL);
    assert.equal(second.status, 201, second.raw);
    const third = await answer(GUEST_A, "POST", "/api/send/uploads", { name: "third.dxf", size: 100, purpose: "file" });
    assert.equal(third.status, 429);
    assert.equal(third.data.code, "limit");
  });

  await check("a password is Rodeo Plus: a guest's finish with one answers 403", async () => {
    const r = await sendFile(GUEST_B, "pw.dxf", SMALL, { password: "secret-word" });
    assert.equal(r.status, 403);
    assert.equal(r.data.code, "plan");
  });

  // ---- the manage key, deleting ----------------------------------------------------------------
  // the send's file, found before it is deleted, so the check after the delete can look for it on disk
  const deletedFile = (db().prepare("SELECT blob FROM sends WHERE token = ?").get(guestToken) as { blob: string }).blob;

  await check("a wrong manage key cannot delete a send (403), the right one can (204)", async () => {
    const wrong = await answer(null, "DELETE", `/api/send/${guestToken}`, undefined, { "X-Send-Key": "not-the-key" });
    assert.equal(wrong.status, 403);
    const right = await answer(null, "DELETE", `/api/send/${guestToken}`, undefined, { "X-Send-Key": guestKey });
    assert.equal(right.status, 204);
    const gone = await answer(null, "GET", `/api/send/${guestToken}`);
    assert.equal(gone.status, 404);
    assert.equal(gone.data.code, "gone");
  });

  await check("the bytes of a deleted send are gone from disk too", async () => {
    const rows = db().prepare("SELECT COUNT(*) AS n FROM sends WHERE token = ?").get(guestToken) as { n: number };
    assert.equal(rows.n, 0);
    const path = join(data, "blobs", deletedFile.slice(0, 2), deletedFile);
    assert.equal(existsSync(path), false, "the file is removed");
  });

  // ---- a signed-in sender on the free plan, and Rodeo Plus ----------------------------------
  let annToken = "";
  let annKey = "";
  await check("a free account's send goes: the server answers its link and manage key", async () => {
    const r = await sendFile(ann, "annual.skp", SMALL);
    assert.equal(r.status, 201, r.raw);
    annToken = r.data.send.token;
    annKey = r.data.manageKey;
  });

  await check("a free account's password and logo are refused (403, a plan)", async () => {
    const pw = await sendFile(ann, "pw2.dxf", SMALL, { password: "secret-word" });
    assert.equal(pw.status, 403);
    assert.equal(pw.data.code, "plan");
    const logo = await sendPicture(ann, "logo", PNG);
    assert.equal(logo.status, 403);
    assert.equal(logo.data.code, "plan");
  });

  await check("a free account's file over the free limit answers 413", async () => {
    const r = await answer(ann, "POST", "/api/send/uploads", { name: "huge.dwg", size: 5 * MB, purpose: "file" });
    assert.equal(r.status, 413);
  });

  await check("a free account's sends a day: the third goes, and the fourth answers 429", async () => {
    // ann has made one today (annual.skp above): two more go, then the limit of three holds
    for (const name of ["day-2.dxf", "day-3.dxf"]) {
      const r = await sendFile(ann, name, SMALL);
      assert.equal(r.status, 201, r.raw);
    }
    const fourth = await answer(ann, "POST", "/api/send/uploads", { name: "day-4.dxf", size: 100, purpose: "file" });
    assert.equal(fourth.status, 429);
    assert.equal(fourth.data.code, "limit");
  });

  await check("another person cannot delete an owner's send, and the owner can", async () => {
    const other = await answer(ben, "DELETE", `/api/send/${annToken}`);
    assert.equal(other.status, 403);
    const owner = await answer(ann, "DELETE", `/api/send/${annToken}`);
    assert.equal(owner.status, 204);
  });

  // ---- Rodeo Plus: password, logo, name, a larger file ---------------------------------------
  let benToken = "";
  let benKey = "";
  await check("Rodeo Plus: a send with a password, a logo and a name", async () => {
    const logo = await sendPicture(ben, "logo", PNG);
    assert.equal(logo.status, 200, logo.raw);
    const poster = await sendPicture(ben, "poster", PNG);
    assert.equal(poster.status, 200, poster.raw);
    const big = fileBytes(3 * MB, "walrus");
    const r = await sendFile(ben, "rhino-model.3dm", big, {
      password: "walrus-word",
      brandName: "Hollis Joinery",
      logo: logo.data.id,
      poster: poster.data.id,
    });
    assert.equal(r.status, 201, r.raw);
    benToken = r.data.send.token;
    benKey = r.data.manageKey;
    assert.equal(r.data.send.password, true);
    assert.equal(r.data.send.brandName, "Hollis Joinery");
    assert.equal(r.data.send.logo, true);
    assert.equal(r.data.send.poster, true);
  });

  await check("a password send: no password answers 401; a wrong one 403; the right one 200", async () => {
    const none = await call(null, "GET", `/api/send/${benToken}/content`);
    assert.equal(none.status, 401);
    const wrong = await call(null, "GET", `/api/send/${benToken}/content`, undefined, { "X-Send-Password": "nope-nope" });
    assert.equal(wrong.status, 403);
    const right = await call(null, "GET", `/api/send/${benToken}/content`, undefined, { "X-Send-Password": "walrus-word" });
    assert.equal(right.status, 200);
    assert.equal(sha(Buffer.from(await right.arrayBuffer())), sha(fileBytes(3 * MB, "walrus")));
  });

  await check("five wrong passwords lock a send: the next try, even the right one, answers 429", async () => {
    // the four wrong ones above were cleared by the right one; five more lock it
    for (let i = 0; i < 5; i++) {
      const r = await call(null, "GET", `/api/send/${benToken}/content`, undefined, { "X-Send-Password": `wrong-${i}-x` });
      assert.equal(r.status, 403);
    }
    const locked = await call(null, "GET", `/api/send/${benToken}/content`, undefined, { "X-Send-Password": "walrus-word" });
    assert.equal(locked.status, 429);
  });

  await check("the logo and the poster come back as their pictures, and an SVG logo is refused", async () => {
    const logo = await call(null, "GET", `/api/send/${benToken}/logo`);
    assert.equal(logo.status, 200);
    assert.equal(logo.headers.get("content-type"), "image/png");
    const poster = await call(null, "GET", `/api/send/${benToken}/poster`);
    assert.equal(poster.status, 200);
    // an SVG is never kept as a logo: its send's finish refuses it, and the send is not made
    const svg = await sendPicture(ben, "logo", Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>"));
    assert.equal(svg.status, 200, svg.raw);
    const start = await answer(ben, "POST", "/api/send/uploads", { name: "svgtest.dxf", size: SMALL.length, purpose: "file" });
    await call(ben, "PUT", `/api/send/uploads/${start.data.id}?offset=0`, SMALL);
    const refused = await answer(ben, "POST", `/api/send/uploads/${start.data.id}/finish`, { logo: svg.data.id });
    assert.equal(refused.status, 400, refused.raw);
    assert.equal(refused.data.code, "picture");
  });

  await check("a logo over 200 KB answers 413 at its start", async () => {
    const r = await answer(ben, "POST", "/api/send/uploads", { name: "logo.png", size: 210 * 1024, purpose: "logo" });
    assert.equal(r.status, 413);
  });

  // a second Rodeo Plus send for the opens: the lock above holds benToken for ten minutes
  let opensToken = "";
  let opensKey = "";
  await check("a Plus send for the opens check is made with a password", async () => {
    const r = await sendFile(ben, "opens.dxf", SMALL, { password: "walrus-word" });
    assert.equal(r.status, 201, r.raw);
    opensToken = r.data.send.token;
    opensKey = r.data.manageKey;
  });

  await check("the opens: a counted open and a download, shown to the owner on Plus with receipts", async () => {
    const open = await call(null, "GET", `/api/send/${opensToken}/content`, undefined, { "X-Send-Password": "walrus-word" });
    assert.equal(open.status, 200);
    const dl = await call(null, "GET", `/api/send/${opensToken}/content?kind=download`, undefined, { "X-Send-Password": "walrus-word" });
    assert.equal(dl.status, 200);
    const counts = await answer(ben, "GET", `/api/send/${opensToken}/opens`);
    assert.equal(counts.status, 200);
    assert.equal(counts.data.opens, 1);
    assert.equal(counts.data.downloads, 1);
    assert.ok(Array.isArray(counts.data.receipts), "receipts for the owner on Plus");
    assert.deepEqual(counts.data.receipts.map((r: { kind: string }) => r.kind).sort(), ["download", "open"]);
    const keyed = await answer(null, "GET", `/api/send/${opensToken}/opens`, undefined, { "X-Send-Key": opensKey });
    assert.equal(keyed.status, 200);
    assert.equal(keyed.data.receipts, null, "the manage key sees the counts only");
    const stranger = await answer(ann, "GET", `/api/send/${opensToken}/opens`);
    assert.equal(stranger.status, 404, "a stranger sees nothing of the opens");
  });

  await check("the signed-in sender lists its sends on /api/send/mine", async () => {
    const r = await answer(ben, "GET", "/api/send/mine");
    assert.equal(r.status, 200);
    assert.ok(r.data.sends.some((s: { token: string }) => s.token === benToken));
    const anon = await answer(null, "GET", "/api/send/mine");
    assert.equal(anon.status, 401);
  });

  // ---- reports ---------------------------------------------------------------------------------
  let reportToken = "";
  await check("a report is mailed to the admins; three reports hide the send", async () => {
    const r = await sendFile(GUEST_C, "reported.dxf", SMALL);
    assert.equal(r.status, 201, r.raw);
    reportToken = r.data.send.token;
    const before = log.length;
    // the same address reporting again and again counts once: three reports are three addresses
    for (let i = 0; i < 4; i++) {
      const rep = await answer(GUEST_A, "POST", `/api/send/${reportToken}/report`);
      assert.equal(rep.status, 204);
    }
    const second = await answer(GUEST_B, "POST", `/api/send/${reportToken}/report`);
    assert.equal(second.status, 204);
    const still = await answer(null, "GET", `/api/send/${reportToken}`);
    assert.equal(still.status, 200, "two addresses' reports do not hide it, however often they report");
    const third = await answer({ cookie: "", ip: "10.9.5.5" }, "POST", `/api/send/${reportToken}/report`);
    assert.equal(third.status, 204);
    const hidden = await answer(null, "GET", `/api/send/${reportToken}`);
    assert.equal(hidden.status, 404, "three reports hide it");
    await until(() => log.slice(before).includes("was reported"), "the report's mail in the log");
  });

  await check("a refused token shape answers 404 gone, never a crash", async () => {
    const r = await answer(null, "GET", "/api/send/short");
    assert.equal(r.status, 404);
    assert.equal(r.data.code, "gone");
  });

  await check("a deleted account takes its sends with it", async () => {
    const r = await sendFile(ann, "keepsake.dxf", SMALL);
    assert.equal(r.status, 201, r.raw);
    const token = r.data.send.token;
    const del = await answer(ann, "DELETE", "/api/me");
    assert.equal(del.status, 204);
    const gone = await answer(null, "GET", `/api/send/${token}`);
    assert.equal(gone.status, 404, "the send went with the account");
  });

  await check("the send page and a link page: the drop box, the link page noindex, and a gone link", async () => {
    const page = await call(null, "GET", "/send");
    const text = await page.text();
    assert.equal(page.status, 200);
    assert.match(text, /Drop a file to send\./);
    assert.match(text, /They open it in their browser\. No account\./);
    assert.doesNotMatch(text, /noindex/, "the send page is for search engines");
    const link = await call(null, "GET", `/send/${benToken}`);
    const linkText = await link.text();
    assert.equal(link.status, 200);
    assert.match(linkText, /<meta name="robots" content="noindex" \/>/);
    assert.match(linkText, /href="\/\?send=/);
    assert.match(linkText, /look=vectorworks/);
    const gone = await call(null, "GET", `/send/${reportToken}`);
    assert.equal(gone.status, 404);
    assert.match(await gone.text(), /This link has gone\./);
  });

  await check("the sitemap lists /send and never a link page", async () => {
    const xml = await (await call(null, "GET", "/sitemap-pages.xml")).text();
    assert.match(xml, /<loc>[^<]*\/send<\/loc>/);
    assert.doesNotMatch(xml, /\/send\//);
  });

  await check("the counts for the admin page record what was made and opened", async () => {
    const rows = db().prepare("SELECT name, count FROM visit_counts WHERE name LIKE 'send:%'").all() as { name: string; count: number }[];
    const by = Object.fromEntries(rows.map((r) => [r.name, r.count]));
    assert.ok((by["send:made"] ?? 0) >= 4, `made ${by["send:made"]}`);
    assert.ok((by["send:opened"] ?? 0) >= 1, `opened ${by["send:opened"]}`);
    assert.ok((by["send:downloaded"] ?? 0) >= 1, `downloaded ${by["send:downloaded"]}`);
    assert.ok((by["send:reported"] ?? 0) >= 3, `reported ${by["send:reported"]}`);
  });

  await check("the total cap: a send past SEND_FILES_MAX answers 507", async () => {
    // the cap is 7 MB: what is kept already counts; a 6 MB file on top of it is refused
    const r = await answer(ben, "POST", "/api/send/uploads", { name: "over.3dm", size: 6 * MB, purpose: "file" });
    assert.equal(r.status, 507, r.raw);
    assert.equal(r.data.code, "full");
  });

  await stopServer();

  // ================================================================================================
  // run 2: the same folder again. A send past its days goes at the start-up sweep, with its file
  // ================================================================================================
  await startServer({});
  await check("a send past its days is swept at start-up, with its bytes", async () => {
    // the swept send is set to end in the past, then the server starts again and sweeps
    const expiring = await startServerSend();
    const database = db();
    database.prepare("UPDATE sends SET expires_at = ? WHERE token = ?").run(new Date(Date.now() - 1000).toISOString(), expiring.token);
    const file = database.prepare("SELECT blob FROM sends WHERE token = ?").get(expiring.token) as { blob: string };
    database.close();
    const path = join(data, "blobs", file.blob.slice(0, 2), file.blob);
    assert.ok(existsSync(path), "the bytes are on disk before the sweep");
    await stopServer();
    await startServer({});
    const after = await answer(null, "GET", `/api/send/${expiring.token}`);
    assert.equal(after.status, 404, "gone after the sweep");
    await until(() => !existsSync(path), "the sweep to remove the bytes");
  });

  // ================================================================================================
  // run 3: SEND=off, then SEND_GUESTS=off on a fresh start
  // ================================================================================================
  await stopServer();
  await startServer({ SEND: "off" });
  await check("SEND=off: the routes answer 404 and the page says sending is closed", async () => {
    const r = await answer(null, "POST", "/api/send/uploads", { name: "a.dxf", size: 10, purpose: "file" });
    assert.equal(r.status, 404);
    assert.equal(r.data.code, "closed");
    const page = await call(null, "GET", "/send");
    assert.match(await page.text(), /Sending files is closed for now\./);
  });
  await stopServer();
  await startServer({ SEND_GUESTS: "off" });
  await check("SEND_GUESTS=off: a guest is asked to sign in (401 auth), a signed-in person is not", async () => {
    const guest = await answer(null, "POST", "/api/send/uploads", { name: "a.dxf", size: 10, purpose: "file" });
    assert.equal(guest.status, 401);
    assert.equal(guest.data.code, "auth");
    const who = await signIn("cal@example.com", "10.9.7.7");
    const signed = await answer(who, "POST", "/api/send/uploads", { name: "a.dxf", size: 10, purpose: "file" });
    assert.equal(signed.status, 201);
  });
} finally {
  await stopServer();
}

console.log(failures === 0 ? "\nall send checks passed" : `\n${failures} send check${failures === 1 ? "" : "s"} FAILED`);
rmSync(data, { recursive: true, force: true });
rmSync(webDist, { recursive: true, force: true });
process.exit(failures === 0 ? 0 : 1);

/** A send made for the sweep check: a guest's small file, its token. */
async function startServerSend(): Promise<{ token: string }> {
  const r = await sendFile({ cookie: "", ip: "10.9.8.8" }, "sweep.dxf", SMALL);
  assert.equal(r.status, 201, r.raw);
  return { token: r.data.send.token as string };
}
