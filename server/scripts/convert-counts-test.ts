// Tests for the converter's counts and the reasons a file didn't open (src/visits.ts, the admin
// overview's converter and failures in src/admin.ts): node scripts/convert-counts-test.ts
// A real server on a loopback port with its own data folder; an admin signs in through an email link.

import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = 19000 + Math.floor(Math.random() * 1000);
const BASE = `http://localhost:${PORT}`;
const data = mkdtempSync(join(tmpdir(), "rodeo-convert-counts-"));
let log = "";

const server: ChildProcess = spawn(process.execPath, ["src/index.ts"], {
  cwd: join(import.meta.dirname, ".."),
  env: {
    ...process.env,
    NODE_ENV: "development",
    PORT: String(PORT),
    DATA_DIR: data,
    PUBLIC_URL: BASE,
    ADMIN_EMAILS: "admin@example.com",
    OPENROUTER_API_KEY: "test-key",
    ANTHROPIC_API_KEY: "",
    CLIENT_IP_HEADER: "x-test-ip",
  },
  stdio: ["ignore", "pipe", "pipe"],
});
server.stdout?.on("data", (d: Buffer) => (log += d.toString()));
server.stderr?.on("data", (d: Buffer) => (log += d.toString()));

const CHROME_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";

async function call(cookie: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`${BASE}${path}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: {
      "X-Requested-With": "openvwx",
      "User-Agent": CHROME_MAC,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(cookie ? { Cookie: cookie } : {}),
      ...headers,
    },
    redirect: "manual",
  });
}

async function json<T>(cookie: string, method: string, path: string, body?: unknown): Promise<T> {
  const res = await call(cookie, method, path, body);
  const text = await res.text();
  assert.ok(res.ok, `${method} ${path} answered ${res.status}: ${text}`);
  return JSON.parse(text) as T;
}

async function until(check: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`timed out waiting for ${what}\n${log}`);
}

async function signIn(email: string): Promise<string> {
  const before = log.length;
  assert.equal((await call("", "POST", "/api/auth/email", { email })).status, 200);
  await until(() => /callback\?token=[\w-]+/.test(log.slice(before)), `${email}'s sign-in link`);
  const link = /(\/api\/auth\/email\/callback\?token=[\w-]+)/.exec(log.slice(before))![1];
  const res = await call("", "GET", link);
  assert.equal(res.status, 302);
  return (res.headers.get("set-cookie") ?? "").split(";")[0];
}

/** An event as a browser at `ip` with the converter's user agent sends it. */
function event(cookie: string, ip: string, body: Record<string, unknown>): Promise<Response> {
  return call(cookie, "POST", "/api/visits", body, { "User-Agent": CHROME_MAC, "x-test-ip": ip, "cf-ipcountry": "GB" });
}

interface Converter {
  visits: number;
  read: number;
  readFailed: number;
  done: number;
  failed: number;
  opened: number;
  pairs: { label: string; count: number }[];
}
interface Failures {
  total: number;
  rows: { kind: string; count: number; byReason: Record<string, number> }[];
}
interface Overview {
  converter: Converter;
  failures: Failures;
}

try {
  await until(() => log.includes("listening"), "the server");
  const admin = await signIn("admin@example.com");
  const guest = "10.0.0.7";

  // a visitor who arrives on the converter, then reads and converts files
  assert.equal((await event("", guest, { event: "visit", entry: "convert", device: "desktop", referrer: null })).status, 204);
  for (let i = 0; i < 3; i++) assert.equal((await event("", guest, { event: "convert", entry: "convert", step: "read", from: "dwg" })).status, 204);
  assert.equal((await event("", guest, { event: "convert", entry: "convert", step: "readfail", from: "rvt" })).status, 204);
  for (let i = 0; i < 2; i++) assert.equal((await event("", guest, { event: "convert", entry: "convert", step: "done", from: "dwg", to: "pdf" })).status, 204);
  assert.equal((await event("", guest, { event: "convert", entry: "convert", step: "fail", from: "dwg", to: "svg" })).status, 204);
  assert.equal((await event("", guest, { event: "convert", entry: "convert", step: "edit", from: "dwg" })).status, 204);

  // what the page must not send is refused, not counted
  const refused: Record<string, unknown>[] = [
    { event: "convert", step: "explode", from: "dwg" },
    { event: "convert", step: "read", from: "DWG" },
    { event: "convert", step: "read", from: "toolongcode9" },
    { event: "convert", step: "read", from: "a b" },
    { event: "convert", step: "read" },
    { event: "convert", step: "done", from: "dwg" },
    { event: "convert", step: "done", from: "dwg", to: "p/df" },
  ];
  for (const body of refused) assert.equal((await event("", guest, body)).status, 400, `refused: ${JSON.stringify(body)}`);

  // a failed check carries the reason; a reason the server doesn't know is not counted under one
  assert.equal((await event("", "10.0.0.8", { event: "check", answer: "failed", format: "rvt", reason: "stopped" })).status, 204);
  assert.equal((await event("", "10.0.0.8", { event: "check", answer: "failed", format: "rvt", reason: "stopped" })).status, 204);
  assert.equal((await event("", "10.0.0.8", { event: "check", answer: "failed", format: "rvt", reason: "mood" })).status, 204);
  assert.equal((await event("", "10.0.0.8", { event: "check", answer: "failed", format: "dwg" })).status, 204);
  assert.equal((await event("", "10.0.0.8", { event: "check", answer: "ok", format: "dwg", reason: "damaged" })).status, 204);

  // the admin's own converter use is left out of the numbers
  assert.equal((await event(admin, "10.0.0.9", { event: "convert", step: "read", from: "dwg" })).status, 204);

  const o = await json<Overview>(admin, "GET", "/api/admin/overview");
  assert.deepEqual(
    { visits: o.converter.visits, read: o.converter.read, readFailed: o.converter.readFailed, done: o.converter.done, failed: o.converter.failed, opened: o.converter.opened },
    { visits: 1, read: 3, readFailed: 1, done: 2, failed: 1, opened: 1 },
    "converter tiles, counted once each",
  );
  assert.deepEqual(o.converter.pairs, [{ label: "dwg to pdf", count: 2 }], "the most used pairs come from finished conversions");

  // the failures: the kind, and each reason. The unknown reason and the reasonless one are not in it; the reason "damaged" on an ok answer isn't either
  assert.equal(o.failures.total, 2);
  assert.equal(o.failures.rows.length, 1);
  assert.equal(o.failures.rows[0].kind, "rvt");
  assert.equal(o.failures.rows[0].count, 2);
  assert.equal(o.failures.rows[0].byReason.stopped, 2);
  assert.equal(o.failures.rows[0].byReason.damaged, 0);

  console.log("converter counts: all checks passed");
} catch (e) {
  console.error(e);
  console.error(log.split("\n").slice(-30).join("\n"));
  process.exitCode = 1;
} finally {
  server.kill();
  rmSync(data, { recursive: true, force: true });
}
