// Tests for Rodeo Plus credit (src/plusCredit.ts) and the webhook that starts it (src/billing.ts):
// node scripts/plus-credit-test.ts
// Real servers on loopback ports, each with its own data folder. Stripe is never reached: a preload
// stub answers the one subscription read the webhook makes from a file this test writes, and refuses
// any other request that leaves the machine. Webhook events are signed with the test's own secret.
// The clock moves only in the last part: the grant functions take `now`, and those checks call them
// in-process on the database the server left behind (renewals are stood in for by moving supporter_until).

import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SECRET = "test-webhook-secret";
const PRICE_MONTHLY = "price_plus_monthly";
const PRICE_YEARLY = "price_plus_yearly";
const PRICE_OLD = "price_plus_2gbp_2025";
const CHROME_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";

// The one request the webhook makes to Stripe (GET a subscription) is answered from a file in the data folder.
const STUB = `
import { readFileSync } from "node:fs";
const realFetch = globalThis.fetch;
const base = "https://api.stripe.com/v1/subscriptions/";
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url.startsWith("https://api.stripe.com/")) {
    if (!url.startsWith(base) || (init.method ?? "GET") !== "GET") throw new Error("the test refuses " + url);
    const subs = JSON.parse(readFileSync(process.env.STRIPE_STUB_FILE, "utf8"));
    const sub = subs[decodeURIComponent(url.slice(base.length))];
    return new Response(JSON.stringify(sub ?? { error: { message: "no stub" } }), { status: sub ? 200 : 404, headers: { "content-type": "application/json" } });
  }
  if (url.startsWith("https://")) throw new Error("the test refuses an outside request: " + url);
  return realFetch(input, init);
};
`;

/** The environment the server and the in-process checks share: billing on, the test's prices, credit on. */
function testEnv(base: string, data: string, extra: Record<string, string>): Record<string, string> {
  return {
    NODE_ENV: "development",
    DATA_DIR: data,
    PUBLIC_URL: base,
    ADMIN_EMAILS: "admin@example.com",
    OPENROUTER_API_KEY: "test-key",
    ANTHROPIC_API_KEY: "",
    CLIENT_IP_HEADER: "x-test-ip",
    AI_CURRENCY: "gbp",
    STRIPE_SECRET_KEY: "sk_test_not_a_real_key",
    STRIPE_WEBHOOK_SECRET: SECRET,
    STRIPE_PRICE_MONTHLY: PRICE_MONTHLY,
    STRIPE_PRICE_YEARLY: PRICE_YEARLY,
    STRIPE_STUB_FILE: join(data, "stripe-stub.json"),
    ...extra,
  };
}

interface Running {
  base: string;
  data: string;
  child: ChildProcess;
  log: () => string;
}

function withoutPlus(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out = { ...env };
  delete out.PLUS_CREDIT_MONTHLY;
  return out;
}

/** A real server on a loopback port with its own data folder; `extra` is added to the shared environment. */
async function startServer(extra: Record<string, string>): Promise<Running> {
  const port = 19000 + Math.floor(Math.random() * 1000);
  const base = `http://localhost:${port}`;
  const data = mkdtempSync(join(tmpdir(), "rodeo-plus-"));
  writeFileSync(join(data, "stripe-stub.json"), "{}");
  let log = "";
  const child = spawn(process.execPath, ["--import", `data:text/javascript,${encodeURIComponent(STUB)}`, "src/index.ts"], {
    cwd: join(import.meta.dirname, ".."),
    // the test's own environment may carry the clock checks' settings: a server starts from the set it is given
    env: { ...withoutPlus(process.env), ...testEnv(base, data, extra), PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout?.on("data", (d: Buffer) => (log += d.toString()));
  child.stderr?.on("data", (d: Buffer) => (log += d.toString()));
  const running: Running = { base, data, child, log: () => log };
  await until(() => log.includes("listening"), "the server", running);
  return running;
}

/** Stops the server (its data folder stays until the caller removes it). */
async function stopServer(server: Running): Promise<void> {
  if (server.child.exitCode !== null) return;
  server.child.kill();
  await new Promise((r) => server.child.once("exit", r));
}

async function until(check: () => boolean, what: string, server: Running): Promise<void> {
  for (let i = 0; i < 150; i++) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`timed out waiting for ${what}\n${server.log()}`);
}

/** A request to the server as a browser sends it; `cookie` signs it in. */
function call(server: Running, cookie: string, method: string, path: string, body?: unknown): Promise<Response> {
  return fetch(`${server.base}${path}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: {
      "X-Requested-With": "openvwx",
      "User-Agent": CHROME_MAC,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    redirect: "manual",
  });
}

async function json<T>(server: Running, cookie: string, method: string, path: string, body?: unknown): Promise<T> {
  const res = await call(server, cookie, method, path, body);
  const text = await res.text();
  assert.ok(res.ok, `${method} ${path} answered ${res.status}: ${text}`);
  return JSON.parse(text) as T;
}

/** Signs `email` in through an email link; resolves with the session cookie. */
async function signIn(server: Running, email: string): Promise<string> {
  const before = server.log().length;
  assert.equal((await call(server, "", "POST", "/api/auth/email", { email })).status, 200);
  await until(() => /callback\?token=[\w-]+/.test(server.log().slice(before)), `${email}'s sign-in link`, server);
  const link = /(\/api\/auth\/email\/callback\?token=[\w-]+)/.exec(server.log().slice(before))![1];
  const res = await call(server, "", "GET", link);
  assert.equal(res.status, 302);
  return (res.headers.get("set-cookie") ?? "").split(";")[0];
}

/** Stripe's signature header for a body: HMAC-SHA256 of "t.body" with the webhook secret. */
function signature(body: string): string {
  const t = Math.floor(Date.now() / 1000);
  return `t=${t},v1=${createHmac("sha256", SECRET).update(`${t}.${body}`).digest("hex")}`;
}

/** Sends a webhook event, signed; `badSignature` sends it with a signature that does not match. */
function webhook(server: Running, event: Record<string, unknown>, badSignature = false): Promise<Response> {
  const body = JSON.stringify(event);
  return fetch(`${server.base}/api/billing/webhook`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "stripe-signature": badSignature ? "t=1,v1=00" : signature(body) },
    body,
  });
}

let seq = 0;

/** A Stripe subscription as the webhook reads it (the stub hands it back when the webhook fetches it). */
function subscription(id: string, customer: string, price: string, periodDays = 31, status = "active"): Record<string, unknown> {
  const start = Math.floor(Date.now() / 1000);
  return {
    id,
    object: "subscription",
    status,
    customer,
    start_date: start,
    current_period_end: start + periodDays * 86400,
    items: { data: [{ price: { id: price }, current_period_end: start + periodDays * 86400 }] },
  };
}

function setStub(server: Running, sub: Record<string, unknown>): void {
  const file = join(server.data, "stripe-stub.json");
  const subs = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  subs[sub.id as string] = sub;
  writeFileSync(file, JSON.stringify(subs));
}

/** The checkout event the webhook gets when a subscription starts. */
function checkoutEvent(userId: string, sub: Record<string, unknown>): Record<string, unknown> {
  seq++;
  return {
    id: `evt_plus_test_${seq}`,
    type: "checkout.session.completed",
    data: {
      object: { id: `cs_plus_test_${seq}`, object: "checkout.session", mode: "subscription", client_reference_id: userId, customer: sub.customer, subscription: sub.id, payment_status: "paid" },
    },
  };
}

function changeEvent(type: string, sub: Record<string, unknown>): Record<string, unknown> {
  seq++;
  return { id: `evt_plus_test_${seq}`, type, data: { object: sub } };
}

interface Credit {
  balance: number;
  moves: { kind: string; amount: number; note?: string }[];
  plusNext?: { amount: number; at: string } | null;
}

/** The balance, the grants and the next month of Plus credit, as the credit page reports them. */
async function creditOf(server: Running, cookie: string): Promise<Credit> {
  const c = await json<Credit & { moves: (Credit["moves"][number] & { at: string })[] }>(server, cookie, "GET", "/api/ai/credit");
  return { balance: c.balance, moves: c.moves.map(({ kind, amount, note }) => (note ? { kind, amount, note } : { kind, amount })), plusNext: c.plusNext ?? null };
}

/** The user ids by email, from the admin's account list. */
async function idsOf(server: Running, admin: string): Promise<Record<string, string>> {
  const page = await json<{ users: { id: string; email: string }[] }>(server, admin, "GET", "/api/admin/users");
  return Object.fromEntries(page.users.map((u) => [u.email, u.id]));
}

/** The server with Rodeo Plus credit on: the webhook, the credit page, the config, and a comped member. */
async function checkOn(): Promise<{ data: string }> {
  const on = await startServer({ PLUS_CREDIT_MONTHLY: "5" });
  try {
    const cfg = await json<{ plusCredit: number; billing: boolean }>(on, "", "GET", "/api/config");
    assert.equal(cfg.plusCredit, 5, "the config says what Plus credit is");
    assert.equal(cfg.billing, true);

    const admin = await signIn(on, "admin@example.com");
    const alice = await signIn(on, "alice@example.com");
    const bea = await signIn(on, "bea@example.com");
    const dee = await signIn(on, "dee@example.com");
    await signIn(on, "cy@example.com");
    const oz = await signIn(on, "oz@example.com");
    const eve = await signIn(on, "eve@example.com");
    const pat = await signIn(on, "pat@example.com");
    const free = await signIn(on, "free@example.com");
    const ids = await idsOf(on, admin);
    assert.deepEqual(await creditOf(on, free), { balance: 0, moves: [], plusNext: null }, "a free account gets nothing");

    assert.equal((await webhook(on, checkoutEvent(ids["alice@example.com"], subscription("sub_x", "cus_x", PRICE_MONTHLY)), true)).status, 400, "a bad signature is refused");

    // a new monthly member: the first month is given when Plus starts
    const aliceSub = subscription("sub_alice", "cus_alice", PRICE_MONTHLY);
    setStub(on, aliceSub);
    const aliceEvent = checkoutEvent(ids["alice@example.com"], aliceSub);
    assert.equal((await webhook(on, aliceEvent)).status, 200);
    let c = await creditOf(on, alice);
    assert.equal(c.balance, 5, "the first month is given when Plus starts");
    assert.deepEqual(c.moves, [{ kind: "grant", amount: 5, note: "Rodeo Plus credit" }]);
    assert.ok(c.plusNext && c.plusNext.amount === 5 && Date.parse(c.plusNext.at) > Date.now(), "the next month is shown, in the future");

    // the same event sent again is not a second month
    assert.equal((await webhook(on, aliceEvent)).status, 200);
    assert.equal((await creditOf(on, alice)).balance, 5, "the same event twice grants once");
    // a renewal of the same subscription does not give the next month early
    assert.equal((await webhook(on, changeEvent("customer.subscription.updated", aliceSub))).status, 200);
    assert.equal((await creditOf(on, alice)).balance, 5, "a renewal gives nothing before its month is due");

    // a yearly member gets the first month now and the rest monthly (checked in-process below)
    const beaSub = subscription("sub_bea", "cus_bea", PRICE_YEARLY, 365);
    setStub(on, beaSub);
    assert.equal((await webhook(on, checkoutEvent(ids["bea@example.com"], beaSub))).status, 200);
    c = await creditOf(on, bea);
    assert.equal(c.balance, 5, "a yearly member gets the first month too");
    assert.ok(c.plusNext && c.plusNext.amount === 5, "a yearly member is shown the next month");

    // a second monthly member, for the clock checks
    const deeSub = subscription("sub_dee", "cus_dee", PRICE_MONTHLY);
    setStub(on, deeSub);
    assert.equal((await webhook(on, checkoutEvent(ids["dee@example.com"], deeSub))).status, 200);
    assert.equal((await creditOf(on, dee)).balance, 5);

    // a comped member (an admin's grant, no subscription) gets none
    assert.equal((await call(on, admin, "POST", `/api/admin/users/${ids["cy@example.com"]}/plus`, { months: 1 })).status, 200);
    assert.deepEqual(await creditOf(on, await signIn(on, "cy@example.com")), { balance: 0, moves: [], plusNext: null }, "a comped member gets no Plus credit");

    // a subscription on a price no longer configured gets none, and keeps its price
    const ozSub = subscription("sub_oz", "cus_oz", PRICE_OLD);
    setStub(on, ozSub);
    assert.equal((await webhook(on, checkoutEvent(ids["oz@example.com"], ozSub))).status, 200);
    assert.deepEqual(await creditOf(on, oz), { balance: 0, moves: [], plusNext: null }, "an old-price member gets no credit");

    // a member of a hundred days on an old price moves to today's: one month from now, none for the months before
    const hundredDaysAgo = Math.floor(Date.now() / 1000) - 100 * 86400;
    const patOld = { ...subscription("sub_pat", "cus_pat", PRICE_OLD), start_date: hundredDaysAgo };
    setStub(on, patOld);
    assert.equal((await webhook(on, checkoutEvent(ids["pat@example.com"], patOld))).status, 200);
    assert.equal((await creditOf(on, pat)).balance, 0, "nothing while on the old price");
    const patNew = { ...subscription("sub_pat", "cus_pat", PRICE_MONTHLY), start_date: hundredDaysAgo };
    setStub(on, patNew);
    assert.equal((await webhook(on, changeEvent("customer.subscription.updated", patNew))).status, 200);
    c = await creditOf(on, pat);
    assert.equal(c.balance, 5, "moving to today's price gives one month, not the months on the old price");
    assert.ok(c.plusNext, "and the next month is shown");
    assert.equal((await webhook(on, changeEvent("customer.subscription.updated", patNew))).status, 200);
    assert.equal((await creditOf(on, pat)).balance, 5, "the same change told again gives nothing more");

    // set to end at the period end: this month stays, no next month is shown, and renewal back on shows it again
    const eveSub = subscription("sub_eve", "cus_eve", PRICE_MONTHLY);
    setStub(on, eveSub);
    assert.equal((await webhook(on, checkoutEvent(ids["eve@example.com"], eveSub))).status, 200);
    assert.equal((await creditOf(on, eve)).balance, 5);
    assert.equal((await webhook(on, changeEvent("customer.subscription.updated", { ...eveSub, cancel_at_period_end: true }))).status, 200);
    c = await creditOf(on, eve);
    assert.equal(c.balance, 5, "a month already given stays when renewal is turned off");
    assert.equal(c.plusNext, null, "no next month is shown once the subscription is set to end");
    assert.equal((await webhook(on, changeEvent("customer.subscription.updated", eveSub))).status, 200);
    assert.ok((await creditOf(on, eve)).plusNext, "turning renewal back on shows the next month again");

    // cancelled: the credit given stays, and nothing more is shown or given
    assert.equal((await webhook(on, changeEvent("customer.subscription.deleted", { ...aliceSub, status: "canceled" }))).status, 200);
    c = await creditOf(on, alice);
    assert.equal(c.balance, 5, "credit already given stays after a cancel");
    assert.equal(c.plusNext, null, "nothing is shown as next after a cancel");
    return { data: on.data };
  } catch (e) {
    await stopServer(on);
    rmSync(on.data, { recursive: true, force: true });
    throw e;
  } finally {
    await stopServer(on);
  }
}

/** The server with the amount unset: Plus is on, and nothing is given. */
async function checkOff(): Promise<void> {
  const off = await startServer({});
  try {
    const cfg = await json<{ plusCredit: number }>(off, "", "GET", "/api/config");
    assert.equal(cfg.plusCredit, 0, "off by default: the config shows no amount");
    const admin = await signIn(off, "admin@example.com");
    const member = await signIn(off, "member@example.com");
    const memberId = (await idsOf(off, admin))["member@example.com"];
    const sub = subscription("sub_member_off", "cus_member_off", PRICE_MONTHLY);
    setStub(off, sub);
    assert.equal((await webhook(off, checkoutEvent(memberId, sub))).status, 200);
    assert.deepEqual(await creditOf(off, member), { balance: 0, moves: [], plusNext: null }, "off by default: nothing is given");
  } finally {
    await stopServer(off);
    rmSync(off.data, { recursive: true, force: true });
  }
}

/** The clock checks: the grant functions with `now` on the database the on-server left behind. */
async function checkClock(data: string): Promise<void> {
  Object.assign(process.env, testEnv("http://localhost:1", data, { PLUS_CREDIT_MONTHLY: "5" }));
  const { openDatabase, get, run } = await import("../src/db.ts");
  const db = openDatabase();
  try {
    const { grantDuePlusCredit, grantAllDuePlusCredit, nextPlusCredit, addMonthsUtc } = await import("../src/plusCredit.ts");
    const { MICRO } = await import("../src/credit.ts");
    const row = (email: string) => get<{ id: string; since: string; balance: number }>("SELECT id, supporter_since AS since, ai_credit AS balance FROM users WHERE email = ?", email)!;
    const due = (email: string, months: number): Date => addMonthsUtc(Date.parse(row(email).since), months);
    const grants = (email: string): number => get<{ n: number }>("SELECT COUNT(*) AS n FROM plus_credit_grants WHERE user_id = ?", row(email).id)!.n;
    const balance = (email: string): number => row(email).balance / MICRO;
    const grant = (email: string, when: Date): number => grantDuePlusCredit({ id: row(email).id }, when);

    // a yearly member: twelve months in a year, one a month, none for the year after
    const bea = "bea@example.com";
    for (let k = 1; k <= 5; k++) assert.equal(grant(bea, due(bea, k)), 1, `month ${k} of the year is given in its month`);
    // renewal turned off part-way: the months already paid for still come, and none on the day the year ends
    run("UPDATE users SET supporter_renews = 0 WHERE email = ?", bea);
    for (let k = 6; k <= 11; k++) assert.equal(grant(bea, due(bea, k)), 1, `month ${k} still comes with renewal off: the year was paid for`);
    assert.equal(nextPlusCredit(row(bea).id, due(bea, 11)), null, "with renewal off, no month is shown for the day the year ends");
    assert.equal(grants(bea), 12, "a yearly member gets twelve months in a year, not one");
    assert.equal(balance(bea), 60);
    assert.equal(grant(bea, due(bea, 13)), 0, "nothing after the year it was paid for");

    // a monthly member: each month once, a month later the next, and the housekeeping tick gives the due one
    const dee = "dee@example.com";
    // renewals would move supporter_until on; here it is moved ahead by hand
    run("UPDATE users SET supporter_until = ? WHERE email = ?", due(dee, 13).toISOString(), dee);
    assert.equal(grant(dee, due(dee, 1)), 1, "a month later the next amount");
    assert.equal(grant(dee, due(dee, 1)), 0, "the same month is not given twice");
    assert.equal(grant(dee, due(dee, 2)), 1);
    assert.equal(balance(dee), 15);
    const next = nextPlusCredit(row(dee).id, due(dee, 2));
    assert.ok(next && next.amount === 5 && next.at === due(dee, 3).toISOString(), "the next month is the one after");
    assert.equal(grantAllDuePlusCredit(due(dee, 3)), 1, "the housekeeping tick gives the due month and nothing else");
    assert.equal(balance(dee), 20);
    assert.equal(grants(dee), 4);

    // a cancelled member, past where supporter_until was: nothing more
    const alice = "alice@example.com";
    assert.equal(grant(alice, due(alice, 2)), 0, "after a cancel and past supporter_until, nothing more is given");
    assert.equal(balance(alice), 5, "credit already given stays");
    assert.equal(grants(alice), 1);

    // a comped member and an old-price member have no subscription to give on
    assert.equal(grant("cy@example.com", due("cy@example.com", 1)), 0, "a comped member gets none");
    assert.equal(grant("oz@example.com", due("oz@example.com", 1)), 0, "an old-price member gets none");
  } finally {
    db.close();
  }
}

// The on-server's data folder is kept until the clock checks finish.
const { data: onData } = await checkOn();
try {
  await checkClock(onData);
  await checkOff();
  console.log("plus credit checks passed");
} finally {
  rmSync(onData, { recursive: true, force: true });
}
