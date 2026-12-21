// Checks the sponsor enquiry route (sponsorEnquiry.ts, POST /api/sponsor/enquiry): a good enquiry is
// mailed to the enquiry address with the visitor's address as Reply-To, the bad ones are refused with
// their messages, the honeypot is dropped quietly, five an hour per address then 429, no address or a
// web address set is 404, a signed-in sender's account is named, and a mail that fails is 502. Real
// HTTP against a server started here. Mail is read from the development log line (no mail service
// set), and the Reply-To and the send failure through a stand-in for Cloudflare's mail API, which the
// route reaches when it is set. Prints an ok line per check; exits 1 on any failure.
//
// Run: cd server && node src/sponsorEnquiry.check.ts

import { mkdtempSync, rmSync } from "node:fs";
import { createServer, type Server as HttpServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { serve } from "@hono/node-server";
import { Hono } from "hono";

// the data folder and the public address are read when config.ts loads, so they are set first
const dir = mkdtempSync(join(tmpdir(), "sponsor-enquiry-"));
process.env.DATA_DIR = dir;
process.env.PUBLIC_URL = "http://127.0.0.1";
process.env.NODE_ENV = "development";
delete process.env.SPONSOR_CONTACT;
delete process.env.SMTP_URL;
delete process.env.CLOUDFLARE_ACCOUNT_ID;
delete process.env.CLOUDFLARE_EMAIL_TOKEN;

const { config } = await import("./config.ts");
const { database, openDatabase } = await import("./db.ts");
const { csrf, onError } = await import("./http.ts");
const { registerAuth } = await import("./auth.ts");
const { registerSponsorEnquiry } = await import("./sponsorEnquiry.ts");
const { saveSetting } = await import("./settings.ts");
const { setMailApiBaseForTests, setMailTimingForTests } = await import("./mail.ts");

const CONTACT = "sponsor@example.com";
const API_ACCOUNT = { accountId: "check-account", token: "check-token" };

let failures = 0;
let BASE = "";

function expect(label: string, ok: boolean, detail = ""): void {
  console.log(ok ? `ok   ${label}` : `FAIL ${label}${detail ? ` (${detail})` : ""}`);
  if (!ok) failures++;
}

// the development mailer prints each message as "[mail] to <address>: <subject>" then its text; keep those
const mails: string[] = [];
const realLog = console.log;
console.log = (...args: unknown[]) => {
  if (typeof args[0] === "string" && args[0].startsWith("[mail] to ")) mails.push(args[0]);
  else realLog(...args);
};

/** The mail with no service set: it is only logged. */
function useLog(): void {
  config.mailApi = null;
  config.smtpUrl = null;
}

/** The mail through the stand-in for Cloudflare's API, which records what it is sent. */
function useApi(): void {
  config.mailApi = API_ACCOUNT;
}

interface Sent {
  to: string[];
  subject: string;
  text: string;
  reply_to?: string;
}
const sentByApi: Sent[] = [];
let apiDown = false;
const stand: HttpServer = createServer((req, res) => {
  let raw = "";
  req.on("data", (d: Buffer) => (raw += d.toString()));
  req.on("end", () => {
    if (apiDown) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ success: false, errors: [{ code: 1, message: "unavailable" }] }));
      return;
    }
    sentByApi.push(JSON.parse(raw) as Sent);
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ success: true, result: { message_id: "check-1" } }));
  });
});

interface Answer {
  readonly status: number;
  readonly body: Record<string, any>;
  readonly cookies: string[];
}

/** A request to the server; a change carries the CSRF header, as the editor sends it. `ip` names the client for the rate limit. */
async function call(method: string, path: string, json?: unknown, opts: { cookie?: string; ip?: string } = {}): Promise<Answer> {
  const headers: Record<string, string> = { "x-requested-with": "openvwx" };
  if (json !== undefined) headers["content-type"] = "application/json";
  if (opts.cookie) headers.cookie = opts.cookie;
  if (opts.ip) headers["x-forwarded-for"] = opts.ip;
  const res = await fetch(`${BASE}${path}`, { method, headers, body: json === undefined ? undefined : JSON.stringify(json), redirect: "manual" });
  const text = await res.text();
  let body: Record<string, any> = {};
  try {
    body = JSON.parse(text) as Record<string, any>;
  } catch {
    // a redirect has no JSON body
  }
  return { status: res.status, body, cookies: res.headers.getSetCookie() };
}

function enquire(body: unknown, ip: string, cookie?: string): Promise<Answer> {
  return call("POST", "/api/sponsor/enquiry", body, { ip, cookie });
}

/** The mail logged for a subject to an address, from the lines printed since `from`. */
function loggedSince(from: number, to: string, subject: string): string | undefined {
  return mails.slice(from).find((m) => m.startsWith(`[mail] to ${to}: ${subject}`));
}

const GOOD = {
  email: "ada@example.com",
  company: "Acme Lighting",
  message: "Hello, we would like to sponsor the start page.",
  website: "",
  from: "start",
};

let server: Server | null = null;

try {
  await new Promise<void>((resolve) => stand.listen(0, "127.0.0.1", () => resolve()));
  setMailApiBaseForTests(`http://127.0.0.1:${(stand.address() as AddressInfo).port}`);
  setMailTimingForTests({ connectionTimeout: 1000, greetingTimeout: 1000, socketTimeout: 1000 }, [5, 5]);

  openDatabase();
  saveSetting("sponsorContact", CONTACT);
  const app = new Hono();
  app.onError(onError);
  app.use("/api/*", csrf);
  registerAuth(app);
  registerSponsorEnquiry(app);
  server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 }) as Server;
  await once(server, "listening");
  BASE = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  // 1. Mail with no service set is logged. A good enquiry from the start screen: 201, and the log line
  // names the enquiry address, the subject with the company, and the sender, the company, where it was asked and when.
  useLog();
  const first = await enquire(GOOD, "203.0.113.1");
  expect("a good enquiry is answered 201 ok", first.status === 201 && first.body.ok === true, `${first.status} ${JSON.stringify(first.body)}`);
  const logged = loggedSince(0, CONTACT, "Sponsoring Rodeo: Acme Lighting");
  expect("it is logged to the enquiry address with the company in the subject", logged !== undefined);
  expect("the log line carries the sender, the company, the start screen and a time", !!logged && logged.includes("From: ada@example.com") && logged.includes("Company: Acme Lighting") && logged.includes("Asked from: the start screen") && /Sent: \d{4}-\d{2}-\d{2}T/.test(logged));
  expect("a visitor who is not signed in has no Account line", !!logged && !logged.includes("Account:"));
  expect("the message comes first in the mail's text", !!logged && logged.split("\n")[1] === GOOD.message);

  // 2. A bad address, and a message that is too short (whitespace is not a message)
  const noAt = await enquire({ ...GOOD, email: "ada@" }, "203.0.113.1");
  expect("an address that is not one is 400 bad_email", noAt.status === 400 && noAt.body.code === "bad_email" && noAt.body.error === "Enter a valid email address", `${noAt.status} ${JSON.stringify(noAt.body)}`);
  const short = await enquire({ ...GOOD, message: "Hi there" }, "203.0.113.1");
  expect("a message under ten characters is 400 bad_message", short.status === 400 && short.body.code === "bad_message" && short.body.error === "Write a few words first", `${short.status} ${JSON.stringify(short.body)}`);
  const blank = await enquire({ ...GOOD, message: "         " }, "203.0.113.6");
  expect("a message of spaces is 400 too", blank.status === 400 && blank.body.code === "bad_message");

  // 3. The honeypot: a filled website field is answered 201 and nothing is mailed
  const before = mails.length;
  const bot = await enquire({ ...GOOD, website: "https://spam.example" }, "203.0.113.1");
  expect("a filled honeypot is answered 201 ok", bot.status === 201 && bot.body.ok === true, `${bot.status}`);
  expect("a filled honeypot mails nothing", mails.length === before);

  // 4. Counting every request, the fifth within the hour is taken (from the bar, no company, so the subject is the address); the sixth is 429
  const fifth = await enquire({ ...GOOD, company: "", from: "bar" }, "203.0.113.1");
  expect("the fifth enquiry in the hour is taken", fifth.status === 201, `${fifth.status}`);
  const barLine = loggedSince(before, CONTACT, "Sponsoring Rodeo: ada@example.com");
  expect("from the bar: the subject is the address and the line says the guest bar", !!barLine && barLine.includes("Asked from: the guest bar") && !barLine.includes("Company:"));
  const sixth = await enquire(GOOD, "203.0.113.1");
  expect("the sixth within the hour is 429", sixth.status === 429 && sixth.body.code === "rate_limited" && sixth.body.error === "That's a lot of messages in an hour. Try again later.", `${sixth.status} ${JSON.stringify(sixth.body)}`);

  // 5. No address set, or a web address set: 404, and nothing is mailed
  const mailsBeforeNone = mails.length;
  saveSetting("sponsorContact", "");
  const none = await enquire(GOOD, "203.0.113.2");
  expect("with no enquiry address set it is 404 not_found", none.status === 404 && none.body.code === "not_found" && none.body.error === "Sponsor enquiries are not taken here", `${none.status} ${JSON.stringify(none.body)}`);
  saveSetting("sponsorContact", "https://example.com/sponsor");
  const web = await enquire(GOOD, "203.0.113.2");
  expect("with a web address as the contact it is 404 too", web.status === 404 && web.body.code === "not_found");
  expect("neither mails anything", mails.length === mailsBeforeNone);
  saveSetting("sponsorContact", CONTACT);

  // 6. Signed in: the account's address is named in the mail. The sign-in is the emailed link, as the editor does it.
  const link = await call("POST", "/api/auth/email", { email: "ada@example.com", redirect: "/" }, { ip: "203.0.113.3" });
  const mailLine = mails.slice(before).find((m) => m.startsWith("[mail] to ada@example.com:")) ?? "";
  const token = /callback\?token=([A-Za-z0-9_-]+)/.exec(mailLine)?.[1] ?? "";
  const signed = token ? await call("GET", `/api/auth/email/callback?token=${token}`, undefined, { ip: "203.0.113.3" }) : null;
  const cookie = (signed?.cookies ?? []).map((c) => c.split(";")[0]).join("; ");
  expect("the emailed link signs the check's visitor in", link.status === 200 && token !== "" && cookie !== "", `${link.status} ${token !== ""}`);

  // 7. Mail through the stand-in for Cloudflare's API: the Reply-To is the visitor's address, the account line is there when signed in
  useApi();
  const lee = await enquire({ ...GOOD, email: "Lee@Example.com", company: "" }, "203.0.113.4");
  expect("an enquiry sent through the API is answered 201", lee.status === 201, `${lee.status}`);
  const leeSent = sentByApi.at(-1);
  expect("it is sent to the enquiry address, as one recipient", leeSent?.to.length === 1 && leeSent.to[0] === CONTACT, JSON.stringify(leeSent?.to));
  expect("its Reply-To is the visitor's address, lower-cased", leeSent?.reply_to === "lee@example.com", String(leeSent?.reply_to));
  expect("its subject is the subject given (the address when no company)", leeSent?.subject === "Sponsoring Rodeo: lee@example.com", leeSent?.subject);
  expect("its text is the message, a blank line, then the details", leeSent?.text.startsWith(`${GOOD.message}\n\nFrom: lee@example.com\nAsked from: the start screen\nSent: `) === true);

  const signedIn = await enquire(GOOD, "203.0.113.3", cookie);
  const signedSent = sentByApi.at(-1);
  expect("a signed-in visitor's enquiry is 201 and names the account", signedIn.status === 201 && signedSent?.text.includes("Account: ada@example.com") === true, `${signedIn.status}`);

  // 8. A mail that fails is 502, with the words to try again; nothing is taken as sent
  apiDown = true;
  const sentBefore = sentByApi.length;
  const failed = await enquire(GOOD, "203.0.113.5");
  apiDown = false;
  // the route says 502; onError sends a 502 out as 503 (Cloudflare swaps an origin's 502 for its own page), so 503 is what arrives
  expect("a mail that does not send is 503 with the words to try again", failed.status === 503 && failed.body.error === "It didn't send. Try again in a minute." && failed.body.code === "mail_failed", `${failed.status} ${JSON.stringify(failed.body)}`);
  expect("a failed mail is not in the stand-in's records", sentByApi.length === sentBefore);
} catch (err) {
  console.error(err);
  failures++;
} finally {
  console.log = realLog;
  useLog();
  server?.close();
  stand.close();
  try {
    database().close();
  } catch {
    // already closed
  }
  rmSync(dir, { recursive: true, force: true });
}

console.log(failures === 0 ? "all good" : `${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
