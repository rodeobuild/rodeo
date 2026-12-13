// Tests for the admin page's Sends tab (server/src/sendAdmin.ts): node scripts/send-admin-test.ts
// A real server on a loopback port with its own data folder. Five sends are made (guests and
// accounts), three of them are reported from three addresses, and then an admin lists, hides,
// un-hides and deletes them. Each check is one named line, ok or FAIL.

import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const PORT = Number(process.env.SEND_ADMIN_TEST_PORT ?? 8871);
const BASE = `http://localhost:${PORT}`;
const data = mkdtempSync(join(tmpdir(), "rodeo-send-admin-"));
const MB = 1024 * 1024;
const CAP = 50 * MB;
let log = "";
let server: ChildProcess | null = null;

const CHROME_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";

async function startServer(): Promise<void> {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: "development",
    PORT: String(PORT),
    DATA_DIR: data,
    PUBLIC_URL: BASE,
    ADMIN_EMAILS: "admin@example.com",
    CLIENT_IP_HEADER: "x-test-ip",
    SEND_GUEST_BYTES: String(2 * MB),
    SEND_GUEST_PER_DAY: "10",
    SEND_FREE_BYTES: String(4 * MB),
    SEND_FREE_PER_DAY: "10",
    SEND_FILES_MAX: String(CAP),
    MAX_UPLOAD_BYTES: String(8 * MB),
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

/** Someone: a session cookie (empty for a guest) and the address the server sees their calls from. */
interface Who {
  readonly cookie: string;
  readonly ip: string;
}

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

/** One request with its status and its JSON body (empty when the answer is not JSON). */
interface Answer {
  readonly status: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  readonly data: any;
  readonly raw: string;
}

async function answer(who: Who | null, method: string, path: string, body?: unknown): Promise<Answer> {
  const res = await call(who, method, path, body);
  const raw = await res.text();
  let data: unknown = {};
  try {
    data = JSON.parse(raw);
  } catch {
    // not JSON
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { status: res.status, data: data as any, raw };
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
  assert.equal((await call({ cookie: "", ip }, "POST", "/api/auth/email", { email })).status, 200);
  await until(() => /callback\?token=[\w-]+/.test(log.slice(before)), `${email}'s sign-in link`);
  const link = /(\/api\/auth\/email\/callback\?token=[\w-]+)/.exec(log.slice(before))![1];
  const res = await call({ cookie: "", ip }, "GET", link);
  assert.equal(res.status, 302);
  return { cookie: (res.headers.get("set-cookie") ?? "").split(";")[0], ip };
}

/** The database, read or changed directly (the test's own setup and its checks of the files). */
function db(): DatabaseSync {
  return new DatabaseSync(join(data, "openvwx.db"));
}

/** The bytes of a drawing-like file of `size` bytes, with a recognisable pattern. */
function fileBytes(size: number, tag: string): Buffer {
  const out = Buffer.alloc(size);
  for (let i = 0; i < size; i++) out[i] = (i * 31 + tag.charCodeAt(i % tag.length)) & 0xff;
  return out;
}

/** Sends a file in two parts and finishes it; answers with the finish's answer (the send is in `data.send`). */
async function sendFile(who: Who | null, name: string, bytes: Buffer): Promise<Answer> {
  const start = await answer(who, "POST", "/api/send/uploads", { name, size: bytes.length, purpose: "file" });
  if (start.status !== 201) return start;
  const id = start.data.id as string;
  const half = Math.floor(bytes.length / 2);
  const first = await answer(who, "PUT", `/api/send/uploads/${id}?offset=0`, bytes.subarray(0, half));
  assert.equal(first.status, 200, `first part: ${first.raw}`);
  const second = await answer(who, "PUT", `/api/send/uploads/${id}?offset=${half}`, bytes.subarray(half));
  assert.equal(second.status, 200, `second part: ${second.raw}`);
  return answer(who, "POST", `/api/send/uploads/${id}/finish`, {});
}

/** The admin list's shape for a filter, as the tests read it. */
interface Listed {
  sends: { token: string; name: string; from: string; email: string | null; reports: number; hidden: boolean; password: boolean; size: number }[];
  count: number;
  totals: { kept: number; bytes: number; cap: number; reported: number; hidden: number };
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

const GUEST_1 = { cookie: "", ip: "10.8.2.1" };
const GUEST_2 = { cookie: "", ip: "10.8.2.2" };
const GUEST_3 = { cookie: "", ip: "10.8.2.3" };
const REPORTERS = ["10.8.9.1", "10.8.9.2", "10.8.9.3"];

try {
  await startServer();
  const admin = await signIn("admin@example.com", "10.8.1.1");
  const alice = await signIn("alice@example.com", "10.8.1.2");

  // the five sends, oldest first: a guest's, an account's, a guest's, a guest's (reported), an account's
  const made: { token: string; name: string; size: number }[] = [];
  const plan: [Who, string, number][] = [
    [GUEST_1, "first.dxf", 4096],
    [alice, "alice-plan.dxf", 6000],
    [GUEST_2, "second.dxf", 5000],
    [GUEST_3, "reported.dxf", 7000],
    [alice, "alice-site.dxf", 8000],
  ];
  for (const [who, name, size] of plan) {
    const r = await sendFile(who, name, fileBytes(size, name));
    assert.equal(r.status, 201, `making ${name}: ${r.raw}`);
    made.push({ token: r.data.send.token as string, name, size });
    // a moment between sends, so their times differ and the newest-first order is clear
    await new Promise((res) => setTimeout(res, 20));
  }
  const [first, alicePlan, second, reported, aliceSite] = made as [
    (typeof made)[number],
    (typeof made)[number],
    (typeof made)[number],
    (typeof made)[number],
    (typeof made)[number],
  ];

  // the password flag: a send with a password is Rodeo Plus only, so this one is set in the database
  {
    const d = db();
    d.prepare("UPDATE sends SET password_hash = ? WHERE token = ?").run("scrypt$x$y", alicePlan.token);
    d.close();
  }

  await check("a signed-out visitor gets 401 and a signed-in non-admin 403 on the list", async () => {
    assert.equal((await answer(GUEST_1, "GET", "/api/admin/sends")).status, 401);
    const r = await answer(alice, "GET", "/api/admin/sends");
    assert.equal(r.status, 403, r.raw);
  });

  await check("the list has every send, newest first, with the totals", async () => {
    const r = await answer(admin, "GET", "/api/admin/sends");
    assert.equal(r.status, 200, r.raw);
    const body = r.data as Listed;
    assert.equal(body.count, 5);
    assert.deepEqual(body.sends.map((s) => s.name), ["alice-site.dxf", "reported.dxf", "second.dxf", "alice-plan.dxf", "first.dxf"]);
    assert.equal(body.totals.kept, 5);
    assert.equal(body.totals.bytes, made.reduce((n, s) => n + s.size, 0));
    assert.equal(body.totals.cap, CAP);
    assert.equal(body.totals.reported, 0);
    assert.equal(body.totals.hidden, 0);
  });

  await check("each row says who sent it, and shows no file id or key", async () => {
    const r = await answer(admin, "GET", "/api/admin/sends");
    const body = r.data as Listed;
    const byName = new Map(body.sends.map((s) => [s.name, s]));
    assert.equal(byName.get("alice-site.dxf")?.from, "account");
    assert.equal(byName.get("alice-site.dxf")?.email, "alice@example.com");
    assert.equal(byName.get("first.dxf")?.from, "guest");
    assert.equal(byName.get("first.dxf")?.email, null);
    assert.equal(byName.get("alice-plan.dxf")?.password, true, "the password flag");
    assert.equal(byName.get("first.dxf")?.password, false);
    assert.deepEqual(
      Object.keys(body.sends[0]!).sort(),
      ["createdAt", "downloads", "email", "expiresAt", "from", "hidden", "kind", "name", "opens", "password", "reports", "size", "token"],
    );
  });

  await check("the filters: reported and hidden are empty at first; another filter answers 400", async () => {
    assert.equal(((await answer(admin, "GET", "/api/admin/sends?filter=reported")).data as Listed).count, 0);
    assert.equal(((await answer(admin, "GET", "/api/admin/sends?filter=hidden")).data as Listed).count, 0);
    assert.equal((await answer(admin, "GET", "/api/admin/sends?filter=gone")).status, 400);
  });

  await check("limit and offset page the list; the count stays the whole filter", async () => {
    const a = (await answer(admin, "GET", "/api/admin/sends?limit=2")).data as Listed;
    assert.deepEqual(a.sends.map((s) => s.name), ["alice-site.dxf", "reported.dxf"]);
    assert.equal(a.count, 5);
    const b = (await answer(admin, "GET", "/api/admin/sends?limit=10&offset=4")).data as Listed;
    assert.deepEqual(b.sends.map((s) => s.name), ["first.dxf"]);
  });

  await check("three reports from three addresses hide a send; it shows under Reported and Hidden", async () => {
    for (const ip of REPORTERS) {
      const r = await answer({ cookie: "", ip }, "POST", `/api/send/${reported.token}/report`);
      assert.equal(r.status, 204, r.raw);
    }
    assert.equal((await answer(GUEST_1, "GET", `/api/send/${reported.token}`)).status, 404, "the public link is gone");
    const rep = (await answer(admin, "GET", "/api/admin/sends?filter=reported")).data as Listed;
    assert.deepEqual(rep.sends.map((s) => s.name), ["reported.dxf"]);
    assert.equal(rep.sends[0]!.reports, 3);
    assert.equal(rep.sends[0]!.hidden, true);
    const hid = (await answer(admin, "GET", "/api/admin/sends?filter=hidden")).data as Listed;
    assert.deepEqual(hid.sends.map((s) => s.name), ["reported.dxf"]);
    const all = (await answer(admin, "GET", "/api/admin/sends")).data as Listed;
    assert.equal(all.count, 5);
    assert.equal(all.totals.reported, 1);
    assert.equal(all.totals.hidden, 1);
  });

  await check("a non-admin's hide, un-hide and delete answer 403 and change nothing", async () => {
    assert.equal((await answer(alice, "POST", `/api/admin/sends/${aliceSite.token}/hide`)).status, 403);
    assert.equal((await answer(alice, "POST", `/api/admin/sends/${reported.token}/unhide`)).status, 403);
    assert.equal((await answer(alice, "DELETE", `/api/admin/sends/${aliceSite.token}`)).status, 403);
    assert.equal((await answer(GUEST_2, "POST", `/api/admin/sends/${aliceSite.token}/hide`)).status, 401);
    const all = (await answer(admin, "GET", "/api/admin/sends")).data as Listed;
    assert.equal(all.totals.hidden, 1, "still only the reported send is hidden");
    assert.equal(all.sends.find((s) => s.name === "alice-site.dxf")?.hidden, false);
  });

  await check("a move on a send that does not exist answers 404", async () => {
    const missing = randomBytes(32).toString("base64url");
    assert.equal((await answer(admin, "POST", `/api/admin/sends/${missing}/hide`)).status, 404);
    assert.equal((await answer(admin, "POST", "/api/admin/sends/not-a-token/unhide")).status, 404);
    assert.equal((await answer(admin, "DELETE", `/api/admin/sends/${missing}`)).status, 404);
  });

  await check("un-hide brings the public page back, with its reports at 0", async () => {
    assert.equal((await answer(admin, "POST", `/api/admin/sends/${reported.token}/unhide`)).status, 204);
    assert.equal((await answer(GUEST_1, "GET", `/api/send/${reported.token}`)).status, 200);
    const all = (await answer(admin, "GET", "/api/admin/sends")).data as Listed;
    const row = all.sends.find((s) => s.name === "reported.dxf")!;
    assert.equal(row.hidden, false);
    assert.equal(row.reports, 0);
    assert.equal(all.totals.reported, 0);
    assert.equal(all.totals.hidden, 0);
  });

  await check("hide takes a send's public page down, and keeps its reports", async () => {
    assert.equal((await answer(admin, "POST", `/api/admin/sends/${first.token}/hide`)).status, 204);
    assert.equal((await answer(GUEST_1, "GET", `/api/send/${first.token}`)).status, 404);
    const hid = (await answer(admin, "GET", "/api/admin/sends?filter=hidden")).data as Listed;
    assert.deepEqual(hid.sends.map((s) => s.name), ["first.dxf"]);
    assert.equal(hid.sends[0]!.reports, 0);
  });

  await check("delete removes the row, its file on disk and its public page", async () => {
    const d = db();
    const blob = (d.prepare("SELECT blob FROM sends WHERE token = ?").get(alicePlan.token) as { blob: string }).blob;
    d.close();
    const path = join(data, "blobs", blob.slice(0, 2), blob);
    assert.equal(existsSync(path), true, "the file is there before the delete");
    assert.equal((await answer(admin, "DELETE", `/api/admin/sends/${alicePlan.token}`)).status, 204);
    assert.equal(existsSync(path), false, "the file is gone");
    const d2 = db();
    assert.equal((d2.prepare("SELECT COUNT(*) AS n FROM sends WHERE token = ?").get(alicePlan.token) as { n: number }).n, 0);
    d2.close();
    assert.equal((await answer(GUEST_2, "GET", `/api/send/${alicePlan.token}`)).status, 404);
    const all = (await answer(admin, "GET", "/api/admin/sends")).data as Listed;
    assert.equal(all.count, 4);
    assert.equal(all.totals.kept, 4);
    assert.equal(all.totals.bytes, made.filter((s) => s.token !== alicePlan.token).reduce((n, s) => n + s.size, 0));
  });

  await check("each change left one line in the admin log, and the refused ones none", async () => {
    const r = (await answer(admin, "GET", "/api/admin/log")).data as {
      entries: { admin: string; action: string; target: string | null }[];
    };
    const sends = r.entries.filter((e) => e.action.startsWith("send.")).map((e) => e.action);
    // newest first: the delete, then the hide of "first", then the un-hide of "reported"
    assert.deepEqual(sends, ["send.delete", "send.hide", "send.unhide"]);
    assert.equal(r.entries.find((e) => e.action === "send.delete")?.target, "alice-plan.dxf");
    assert.equal(r.entries.find((e) => e.action === "send.hide")?.admin, "admin@example.com");
    assert.equal(r.entries.find((e) => e.action === "send.unhide")?.target, "reported.dxf");
  });

} catch (err) {
  failures++;
  console.log(`FAIL setup\n     ${err instanceof Error ? err.message : String(err)}`);
} finally {
  await stopServer();
  rmSync(data, { recursive: true, force: true });
}

if (failures > 0) {
  console.log(`\n${failures} check(s) failed`);
  process.exit(1);
}
console.log("\nall send admin checks passed");
