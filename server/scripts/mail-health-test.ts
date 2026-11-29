// Tests for mail's health (src/mailHealth.ts) and the admin System tab's test email
// (src/adminSystem.ts): node scripts/mail-health-test.ts
// A real server on a loopback port with its own data folder, its mail going to a fake of
// Cloudflare's Email Sending API that sends, refuses the request (our side's failure) or bounces
// the address (the address's), as `mode` says. Sign-in links are read from what the fake was sent.

import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AdminSystem, ErrorReportGroup, MailTest } from "../../web/src/platform/protocol.ts";

let mode: "send" | "refuse" | "bounce" = "send";
const sent: { to: string[]; subject: string; text: string }[] = [];
let asked = 0;

const api = createServer(async (req: IncomingMessage, res) => {
  let raw = "";
  for await (const chunk of req) raw += String(chunk);
  const body = JSON.parse(raw) as { to: string[]; subject: string; text: string };
  asked++;
  const answer = (status: number, json: unknown): void => void res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(json));
  if (mode === "refuse") {
    answer(403, { success: false, errors: [{ code: 10000, message: `Authentication error sending to ${body.to[0]}` }] });
  } else if (mode === "bounce") {
    answer(200, { success: true, errors: [], result: { message_id: "<b@x>", permanent_bounces: body.to, suppressed_recipients: [] } });
  } else {
    sent.push(body);
    answer(200, { success: true, errors: [], result: { message_id: `<m${sent.length}@rodeo.test>`, permanent_bounces: [], suppressed_recipients: [] } });
  }
});
await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
const apiAddress = api.address();
const apiPort = typeof apiAddress === "object" && apiAddress ? apiAddress.port : 0;

const PORT = 20000 + Math.floor(Math.random() * 1000);
const BASE = `http://localhost:${PORT}`;
const data = mkdtempSync(join(tmpdir(), "rodeo-mail-health-"));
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
    SMTP_URL: "",
    CLOUDFLARE_ACCOUNT_ID: "acc123",
    CLOUDFLARE_EMAIL_TOKEN: "tok-test",
    MAIL_API_BASE: `http://127.0.0.1:${apiPort}/client/v4`,
  },
  stdio: ["ignore", "pipe", "pipe"],
});
server.stdout?.on("data", (d: Buffer) => (log += d.toString()));
server.stderr?.on("data", (d: Buffer) => (log += d.toString()));

async function call(cookie: string, method: string, path: string, body?: unknown): Promise<Response> {
  return fetch(`${BASE}${path}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { "X-Requested-With": "openvwx", ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(cookie ? { Cookie: cookie } : {}) },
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

/** Signs `email` in through the link in the email the fake API was sent; resolves with the session cookie. */
async function signIn(email: string): Promise<string> {
  const before = sent.length;
  assert.equal((await call("", "POST", "/api/auth/email", { email })).status, 200);
  const mail = sent.slice(before).find((m) => m.to.includes(email));
  assert.ok(mail, `${email}'s sign-in email reached the API`);
  const link = /(\/api\/auth\/email\/callback\?token=[\w-]+)/.exec(mail.text)![1];
  const res = await call("", "GET", link);
  assert.equal(res.status, 302);
  return (res.headers.get("set-cookie") ?? "").split(";")[0];
}

const health = async (cookie: string): Promise<AdminSystem["mail"]> => (await json<AdminSystem>(cookie, "GET", "/api/admin/system")).mail;
const mailGroup = async (cookie: string): Promise<ErrorReportGroup | undefined> =>
  (await json<{ groups: ErrorReportGroup[] }>(cookie, "GET", "/api/admin/reports")).groups.find((g) => g.area === "mail");

try {
  await until(() => log.includes("listening"), "the server");

  // ---- a send that goes --------------------------------------------------------------
  const admin = await signIn("admin@example.com");
  const working = await health(admin);
  assert.equal(working.via, "api");
  assert.ok(working.lastSentAt, "the sign-in email counts as sent");
  assert.deepEqual([working.lastFailedAt, working.lastError, working.failedInARow], [null, null, 0]);
  assert.equal(await mailGroup(admin), undefined, "no report while mail works");
  console.log("ok (a) a sent email is kept as the last one that went");

  // ---- our side fails: kept, reported once, and the report's own email does not loop ---
  mode = "refuse";
  const refused = await call("", "POST", "/api/auth/email", { email: "dana@example.com" });
  assert.equal(refused.status, 503);
  assert.equal(((await refused.json()) as { code: string }).code, "email_unavailable");
  // the report's email to the admin fails as well, and is counted; then it stops
  await until(() => asked >= 3, "the report's own email");
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(asked, 3, "the sign-in email, its failure, and one report email: no more");
  const failing = await health(admin);
  assert.equal(failing.failedInARow, 2, "the sign-in email and the report's email");
  assert.ok(failing.lastFailedAt && failing.lastSentAt, "both times are kept");
  assert.match(failing.lastError ?? "", /answered 403: 10000 Authentication error/);
  assert.ok(!/admin@example\.com|dana@example\.com/.test(failing.lastError ?? ""), "no whole address in the error");
  const group = await mailGroup(admin);
  assert.ok(group, "a report is filed under mail");
  assert.equal(group.message, "An email could not be sent");
  assert.equal(group.count, 2);
  assert.ok(!JSON.stringify(group.latest).includes("dana@example.com"), "the report names nobody");
  console.log("ok (b) a failed send is kept, reported, and its report's email does not loop");

  // ---- the test email says why it failed ---------------------------------------------
  const badTest = await call(admin, "POST", "/api/admin/system/mail-test");
  assert.equal(badTest.status, 422);
  assert.match(((await badTest.json()) as { error: string }).error, /^The test email couldn't be sent: Cloudflare Email Sending answered 403/);
  assert.equal((await health(admin)).failedInARow, 3);
  console.log("ok (c) a test email that fails answers 422 with why");

  // ---- a bounced address is the address's fault, not mail's --------------------------
  mode = "bounce";
  const bounced = await call("", "POST", "/api/auth/email", { email: "gone@example.com" });
  assert.equal(bounced.status, 400);
  assert.equal(((await bounced.json()) as { code: string }).code, "email_refused");
  assert.equal((await health(admin)).failedInARow, 3, "a bounce is not a failure of ours");
  console.log("ok (d) a bounced address is refused and leaves the health alone");

  // ---- mail comes back: the test email goes, the count starts again -------------------
  mode = "send";
  const before = sent.length;
  const test = await json<MailTest>(admin, "POST", "/api/admin/system/mail-test");
  assert.equal(test.to, "admin@example.com");
  assert.equal(test.mail.failedInARow, 0);
  assert.ok(test.mail.lastFailedAt, "the last failure is still shown");
  assert.deepEqual(sent[before]?.to, ["admin@example.com"]);
  assert.equal(sent[before]?.subject, "Rodeo mail test");
  const entries = (await json<{ entries: { action: string }[] }>(admin, "GET", "/api/admin/log")).entries;
  assert.ok(entries.some((e) => e.action === "mail.test"), "the admin log has the test");
  const bob = await signIn("bob@example.com");
  assert.equal((await call(bob, "POST", "/api/admin/system/mail-test")).status, 403, "only admins send it");
  console.log("ok (e) a test email that goes clears the count; only admins may send one");

  console.log("mail health: all checks passed");
} catch (e) {
  console.error(e);
  console.error(log.split("\n").slice(-30).join("\n"));
  process.exitCode = 1;
} finally {
  server.kill();
  api.close();
  rmSync(data, { recursive: true, force: true });
}
