// Checks the six-digit code that comes with an emailed sign-in link (auth.ts): the database upgrade
// from the version before it, the mail's text, a code signing in with its session cookie, single use,
// the link and the code refusing each other, the other address's code, the five-try spend, an expired
// link, the rate limit, the format and the app stores' reviewers' fixed code. Real HTTP against a server started here; mail is read from the
// development log line. Prints an ok line per check; exits 1 on any failure.
//
// Run: cd server && node src/emailCode.check.ts

import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { serve } from "@hono/node-server";
import { Hono } from "hono";

// the data folder and the public address are read when config.ts loads, so they are set first
const dir = mkdtempSync(join(tmpdir(), "email-code-"));
process.env.DATA_DIR = dir;
process.env.PUBLIC_URL = "http://127.0.0.1";
process.env.NODE_ENV = "development";
// the app stores' reviewers' sign-in (check 11)
process.env.STORE_REVIEW_EMAIL = "Review@Example.com";
process.env.STORE_REVIEW_CODE = "424 242";

const { config } = await import("./config.ts");
const { MIGRATIONS, database, get, openDatabase, run } = await import("./db.ts");
const { inMs, nowIso, sha256Hex } = await import("./util.ts");
const { csrf, onError } = await import("./http.ts");
const { registerAccount } = await import("./account.ts");
const { registerAuth } = await import("./auth.ts");

const BASE_VERSION = 18;
const OLD_TOKEN = "link-made-before-the-code-was-added";

let failures = 0;
let BASE = "";

function expect(label: string, ok: boolean, detail = ""): void {
  console.log(ok ? `ok   ${label}` : `FAIL ${label}${detail ? ` (${detail})` : ""}`);
  if (!ok) failures++;
}

// the development mailer prints each message as "[mail] to <address>: <subject>" then its text; keep those lines
const mails: string[] = [];
const realLog = console.log;
console.log = (...args: unknown[]) => {
  if (typeof args[0] === "string" && args[0].startsWith("[mail] to ")) mails.push(args[0]);
  else realLog(...args);
};

interface Answer {
  readonly status: number;
  readonly body: Record<string, any>;
  readonly location: string | null;
  readonly cookies: string[];
}

/** A request to the server; a change carries the CSRF header, as the editor sends it. */
async function call(method: string, path: string, json?: unknown, cookie?: string): Promise<Answer> {
  const headers: Record<string, string> = { "x-requested-with": "openvwx" };
  if (json !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = cookie;
  const res = await fetch(`${BASE}${path}`, { method, headers, body: json === undefined ? undefined : JSON.stringify(json), redirect: "manual" });
  const text = await res.text();
  let body: Record<string, any> = {};
  try {
    body = JSON.parse(text) as Record<string, any>;
  } catch {
    // a redirect or a page has no JSON body
  }
  return { status: res.status, body, location: res.headers.get("location"), cookies: res.headers.getSetCookie() };
}

/** Asks for a link to an address; returns the link's token and the six digits from the mail, and the mail itself. */
async function sendLink(email: string): Promise<{ token: string; code: string; mail: string; status: number }> {
  const before = mails.length;
  const r = await call("POST", "/api/auth/email", { email, redirect: "/", code: true });
  const mail = mails.slice(before).find((m) => m.startsWith(`[mail] to ${email}:`)) ?? "";
  const token = /callback\?token=([A-Za-z0-9_-]+)/.exec(mail)?.[1] ?? "";
  const digits = /type this code where you asked for it: (\d{3}) (\d{3})/.exec(mail);
  return { token, code: digits ? digits[1] + digits[2] : "", mail, status: r.status };
}

/** The code one digit off the right one, so it is a wrong code of the same shape. */
function wrongOf(code: string): string {
  return String((Number(code) + 1) % 1_000_000).padStart(6, "0");
}

/** The stored row of an address's link, for the checks that look inside the database. */
function rowOf(email: string): { code_hash: string | null; code_tries: number; used_at: string | null; expires_at: string } | undefined {
  return get(
    "SELECT code_hash, code_tries, used_at, expires_at FROM magic_links WHERE email = ? ORDER BY created_at DESC LIMIT 1",
    email,
  ) as { code_hash: string | null; code_tries: number; used_at: string | null; expires_at: string } | undefined;
}

let server: Server | null = null;

try {
  // 1. An existing database at version 18 upgrades: built here from the shipped migrations 1 to 18, with a
  // link waiting in it, then opened as the server opens it.
  expect("the migration list has the version 18 entries and one more", MIGRATIONS.length === BASE_VERSION + 1, String(MIGRATIONS.length));
  mkdirSync(config.dataDir, { recursive: true });
  const old = new DatabaseSync(config.dbPath);
  old.exec("PRAGMA journal_mode = WAL");
  old.exec("PRAGMA foreign_keys = ON");
  for (const sql of MIGRATIONS.slice(0, BASE_VERSION)) old.exec(sql);
  old.exec(`PRAGMA user_version = ${BASE_VERSION}`);
  old.prepare("INSERT INTO magic_links (token_hash, email, redirect, created_at, expires_at, used_at, source) VALUES (?, ?, '/', ?, ?, NULL, NULL)").run(
    sha256Hex(OLD_TOKEN),
    "old@example.com",
    nowIso(),
    inMs(15 * 60 * 1000),
  );
  old.close();

  openDatabase();
  const version = Number((database().prepare("PRAGMA user_version").get() as { user_version: number }).user_version);
  expect(`an existing version ${BASE_VERSION} database upgrades to ${BASE_VERSION + 1}`, version === BASE_VERSION + 1, String(version));
  const cols = (database().prepare("PRAGMA table_info(magic_links)").all() as { name: string; dflt_value: string | null }[]);
  const codeHash = cols.find((c) => c.name === "code_hash");
  const codeTries = cols.find((c) => c.name === "code_tries");
  expect("the upgrade adds code_hash and code_tries (default 0)", !!codeHash && !!codeTries && codeTries.dflt_value === "0");
  const oldRow = rowOf("old@example.com");
  expect("a link made before the upgrade has no code and no tries", oldRow?.code_hash === null && oldRow?.code_tries === 0);

  const app = new Hono();
  app.onError(onError);
  app.use("/api/*", csrf);
  registerAccount(app);
  registerAuth(app);
  server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 }) as Server;
  await once(server, "listening");
  BASE = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const oldCallback = await call("GET", `/api/auth/email/callback?token=${OLD_TOKEN}`);
  expect("a link made before the upgrade still signs in through the link", oldCallback.status === 302 && !(oldCallback.location ?? "").includes("signin=failed"), String(oldCallback.location));

  // 2. The mail: the link, then the code in two groups of three, then the expiry sentence.
  const pat = await sendLink("pat@example.com");
  expect("the link request is accepted", pat.status === 200);
  expect("the mail keeps its subject", pat.mail.startsWith("[mail] to pat@example.com: Your Rodeo sign-in link"));
  expect("the mail has the link", pat.token.length > 20);
  expect("the mail has the code as two groups of three", /^\d{6}$/.test(pat.code), pat.code);
  expect(
    "the mail puts the link before the code, and the code before the expiry sentence",
    pat.mail.indexOf("callback?token=") < pat.mail.indexOf("type this code where you asked for it:") &&
      pat.mail.indexOf("type this code") < pat.mail.indexOf("The link works once and expires in 15 minutes."),
  );
  expect("the stored code is a hash, not the digits", rowOf("pat@example.com")?.code_hash === sha256Hex(`pat@example.com:${pat.code}`) && rowOf("pat@example.com")?.code_hash !== pat.code);

  // 2b. A request that asks for no code (the editor's own sign-in, which has no field for one): the link alone.
  const plainBefore = mails.length;
  const plain = await call("POST", "/api/auth/email", { email: "lee@example.com", redirect: "/" });
  const plainMail = mails.slice(plainBefore).find((m) => m.startsWith("[mail] to lee@example.com:")) ?? "";
  expect("a request without code: true is accepted", plain.status === 200);
  expect("its mail has the link and names no code", plainMail.includes("callback?token=") && !plainMail.includes("type this code"), plainMail.slice(0, 200));
  expect("no code is kept for it", rowOf("lee@example.com")?.code_hash === null);

  // 3. A code signs in, with the session cookie, and spaces in it are ignored.
  const spaced = `${pat.code.slice(0, 3)} ${pat.code.slice(3)}`;
  const signed = await call("POST", "/api/auth/email/code", { email: "pat@example.com", code: spaced });
  const cookie = signed.cookies.find((ck) => ck.startsWith("ovx_session="));
  expect("the code signs in: ok, and the session cookie is set", signed.status === 200 && signed.body.ok === true && !!cookie, `${signed.status} ${JSON.stringify(signed.body)}`);
  const me = await call("GET", "/api/me", undefined, cookie?.split(";")[0]);
  expect("the cookie from the code signs in the account", me.body.user?.email === "pat@example.com", JSON.stringify(me.body).slice(0, 120));

  // 4. Single use: the code again fails, and the link fails after the code was used.
  const again = await call("POST", "/api/auth/email/code", { email: "pat@example.com", code: pat.code });
  expect("the code is single use: a second use fails as bad_code", again.status === 400 && again.body.code === "bad_code", JSON.stringify(again.body));
  const linkAfter = await call("GET", `/api/auth/email/callback?token=${pat.token}`);
  expect("the link fails after the code was used", linkAfter.status === 302 && (linkAfter.location ?? "").includes("signin=failed"), String(linkAfter.location));

  // 5. Another address's code, and an address with no link: the same answer, saying nothing of which exist.
  const sam = await sendLink("sam@example.com");
  const otherAddress = await call("POST", "/api/auth/email/code", { email: "other@example.com", code: sam.code });
  const noLinks = await call("POST", "/api/auth/email/code", { email: "nobody@example.com", code: sam.code });
  expect("a code for another address fails as bad_code", otherAddress.status === 400 && otherAddress.body.code === "bad_code");
  expect(
    "an address with no link gets the same answer as another address's code",
    noLinks.status === 400 && noLinks.body.error === otherAddress.body.error && noLinks.body.code === otherAddress.body.code,
  );
  const samSigned = await call("POST", "/api/auth/email/code", { email: "sam@example.com", code: sam.code });
  expect("the right code for its own address still signs in", samSigned.status === 200 && samSigned.body.ok === true);

  // 6. Five wrong codes spend the link; the right code then fails.
  const kim = await sendLink("kim@example.com");
  let wrongAnswers = 0;
  for (let i = 0; i < 5; i++) {
    const r = await call("POST", "/api/auth/email/code", { email: "kim@example.com", code: wrongOf(kim.code) });
    if (r.status === 400 && r.body.code === "bad_code") wrongAnswers++;
  }
  expect("five wrong codes each answer bad_code", wrongAnswers === 5, String(wrongAnswers));
  const kimRow = rowOf("kim@example.com");
  expect("after five tries the link is spent and its tries are 5", kimRow?.used_at !== null && kimRow?.code_tries === 5, JSON.stringify(kimRow));
  const kimRight = await call("POST", "/api/auth/email/code", { email: "kim@example.com", code: kim.code });
  expect("the right code fails after five wrong ones", kimRight.status === 400 && kimRight.body.code === "bad_code");

  // 7. An expired link fails with the code.
  const ash = await sendLink("ash@example.com");
  run("UPDATE magic_links SET expires_at = ? WHERE email = ?", inMs(-1000), "ash@example.com");
  const expired = await call("POST", "/api/auth/email/code", { email: "ash@example.com", code: ash.code });
  expect("an expired link's code fails as bad_code", expired.status === 400 && expired.body.code === "bad_code");

  // 8. The format: a code that isn't six digits is refused, and an email that isn't one is refused the same way.
  const short = await call("POST", "/api/auth/email/code", { email: "pat@example.com", code: "12345" });
  const letters = await call("POST", "/api/auth/email/code", { email: "pat@example.com", code: "abcdef" });
  expect("a code that isn't six digits is bad_code", short.status === 400 && short.body.code === "bad_code" && letters.status === 400 && letters.body.code === "bad_code");
  const badAddress = await call("POST", "/api/auth/email/code", { email: "not-an-address", code: "123456" });
  expect("an address that isn't one is bad_code", badAddress.status === 400 && badAddress.body.code === "bad_code");

  // 9. The link used first: the code then fails, as the link's own second use would.
  const ivy = await sendLink("ivy@example.com");
  const ivyLink = await call("GET", `/api/auth/email/callback?token=${ivy.token}`);
  expect("the link signs in once", ivyLink.status === 302 && !(ivyLink.location ?? "").includes("signin=failed"));
  const ivyCode = await call("POST", "/api/auth/email/code", { email: "ivy@example.com", code: ivy.code });
  expect("after the link was used, its code fails", ivyCode.status === 400 && ivyCode.body.code === "bad_code");

  // 9b. A used link opened again: on to the editor where its own account is signed in, failed anywhere else.
  const ivyCookie = ivyLink.cookies.find((ck) => ck.startsWith("ovx_session="))?.split(";")[0];
  const ivyAgain = await call("GET", `/api/auth/email/callback?token=${ivy.token}`, undefined, ivyCookie);
  expect("a used link opened again by its own signed-in account goes on, not failed", ivyAgain.status === 302 && !(ivyAgain.location ?? "").includes("signin=failed"), String(ivyAgain.location));
  expect("and makes no new session", !ivyAgain.cookies.some((ck) => ck.startsWith("ovx_session=") && ck.split(";")[0] !== ivyCookie));
  const ivyOut = await call("GET", `/api/auth/email/callback?token=${ivy.token}`);
  expect("with nobody signed in it still fails, and signs nobody in", (ivyOut.location ?? "").includes("signin=failed") && !ivyOut.cookies.some((ck) => ck.startsWith("ovx_session=")), String(ivyOut.location));
  const ivyOther = await call("GET", `/api/auth/email/callback?token=${ivy.token}`, undefined, cookie?.split(";")[0]);
  expect("with another account signed in it still fails", (ivyOther.location ?? "").includes("signin=failed"), String(ivyOther.location));

  // 10. The rate limit: ten codes an hour for one address, then 429 with rate_limited.
  const lee = await sendLink("lee@example.com");
  const leeAnswers: number[] = [];
  for (let i = 0; i < 10; i++) leeAnswers.push((await call("POST", "/api/auth/email/code", { email: "lee@example.com", code: wrongOf(lee.code) })).status);
  expect("the first ten codes for an address are answered (400)", leeAnswers.every((s) => s === 400), leeAnswers.join(","));
  const eleventh = await call("POST", "/api/auth/email/code", { email: "lee@example.com", code: lee.code });
  expect("the eleventh code within an hour answers 429 rate_limited", eleventh.status === 429 && eleventh.body.code === "rate_limited", `${eleventh.status} ${JSON.stringify(eleventh.body)}`);

  // 11. The app stores' reviewers: the address set for them gets the code set for it and no mail; a wrong code
  // fails as any does; the code is no use to another address; and the link alone is asked for as before.
  expect("the review address and code are read, lower-cased and unspaced", config.storeReview?.email === "review@example.com" && config.storeReview.code === "424242");
  const mailsBefore = mails.length;
  const asked = await call("POST", "/api/auth/email", { email: "review@example.com", redirect: "/", code: true });
  expect("a code asked for the review address is answered ok and nothing is mailed", asked.status === 200 && mails.length === mailsBefore, `${asked.status} ${mails.length - mailsBefore}`);
  expect("its waiting link holds the hash of the set code", rowOf("review@example.com")?.code_hash === sha256Hex("review@example.com:424242"));
  const reviewWrong = await call("POST", "/api/auth/email/code", { email: "review@example.com", code: "424243" });
  expect("a wrong code for the review address is refused", reviewWrong.status === 400 && reviewWrong.body.code === "bad_code");
  const reviewIn = await call("POST", "/api/auth/email/code", { email: "review@example.com", code: "424 242" });
  const reviewCookie = reviewIn.cookies.map((c) => c.split(";")[0]).join("; ");
  const reviewMe = await call("GET", "/api/me", undefined, reviewCookie);
  expect("the set code signs the review address in", reviewIn.status === 200 && reviewMe.body.user?.email === "review@example.com", `${reviewIn.status} ${JSON.stringify(reviewMe.body).slice(0, 80)}`);
  const reviewAgain = await call("POST", "/api/auth/email/code", { email: "review@example.com", code: "424242" });
  expect("the same code does not sign in twice without being asked for again", reviewAgain.status === 400);
  const noor = await sendLink("noor@example.com");
  expect("another address still gets a mail with a code of its own", noor.status === 200 && /^\d{6}$/.test(noor.code));
  const noorWithReview = await call("POST", "/api/auth/email/code", { email: "noor@example.com", code: "424242" });
  expect("the review code is no use to another address", noor.code === "424242" || noorWithReview.status === 400);
  const linkOnly = await call("POST", "/api/auth/email", { email: "review@example.com", redirect: "/" });
  expect("a link without a code for the review address is mailed as any is", linkOnly.status === 200 && mails.slice(-1)[0]?.startsWith("[mail] to review@example.com:") === true);
} catch (err) {
  console.error(err);
  failures++;
} finally {
  console.log = realLog;
  server?.close();
  try {
    database().close();
  } catch {
    // already closed
  }
  rmSync(dir, { recursive: true, force: true });
}

console.log(failures === 0 ? "all good" : `${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
