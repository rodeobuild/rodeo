// Tests for the sponsor wall (src/sponsorWall.ts), the website logos (src/settings.ts) and the donation
// webhook that brings names (src/billing.ts): node scripts/sponsor-wall-test.ts
// A real server on a loopback port with its own data folder. Stripe is never reached: webhook events are
// signed with the test's own secret. Every name and company here is made up.

import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AdminOverview, AdminWallName, ServerConfig, SponsorWall } from "../../web/src/platform/protocol.ts";

const SECRET = "test-webhook-secret";
const CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";
const port = 19000 + Math.floor(Math.random() * 900);
const base = `http://localhost:${port}`;
const data = mkdtempSync(join(tmpdir(), "rodeo-wall-"));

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

let log = "";
const child: ChildProcess = spawn(process.execPath, ["src/index.ts"], {
  cwd: join(import.meta.dirname, ".."),
  env: {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    NODE_ENV: "development",
    PORT: String(port),
    DATA_DIR: data,
    PUBLIC_URL: base,
    ADMIN_EMAILS: "admin@example.com",
    STRIPE_SECRET_KEY: "sk_test_not_a_real_key",
    STRIPE_WEBHOOK_SECRET: SECRET,
    STRIPE_PRICE_MONTHLY: "price_m",
    STRIPE_PRICE_YEARLY: "price_y",
    FUNDING_LINKS: "Donate|https://example.com/donate",
    SPONSOR_CONTACT: "sponsor@example.com",
  },
  stdio: ["ignore", "pipe", "pipe"],
});
child.stdout?.on("data", (d: Buffer) => (log += d.toString()));
child.stderr?.on("data", (d: Buffer) => (log += d.toString()));

async function until(done: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 150; i++) {
    if (done()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`timed out waiting for ${what}\n${log}`);
}

function call(cookie: string, method: string, path: string, body?: unknown): Promise<Response> {
  return fetch(`${base}${path}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { "X-Requested-With": "openvwx", "User-Agent": CHROME, ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(cookie ? { Cookie: cookie } : {}) },
    redirect: "manual",
  });
}

async function json<T>(cookie: string, method: string, path: string, body?: unknown): Promise<T> {
  const res = await call(cookie, method, path, body);
  const text = await res.text();
  assert.ok(res.ok, `${method} ${path} answered ${res.status}: ${text}`);
  return JSON.parse(text) as T;
}

async function signIn(email: string): Promise<string> {
  const from = log.length;
  assert.equal((await call("", "POST", "/api/auth/email", { email })).status, 200);
  await until(() => /callback\?token=[\w-]+/.test(log.slice(from)), `${email}'s sign-in link`);
  const link = /(\/api\/auth\/email\/callback\?token=[\w-]+)/.exec(log.slice(from))![1];
  return ((await call("", "GET", link)).headers.get("set-cookie") ?? "").split(";")[0];
}

/** Sends a webhook event signed as Stripe signs it (`good` false: with a signature that does not match). */
async function webhook(type: string, object: Record<string, unknown>, good = true): Promise<number> {
  const body = JSON.stringify({ id: "evt_wall", type, data: { object } });
  const t = Math.floor(Date.now() / 1000);
  const v1 = good ? createHmac("sha256", SECRET).update(`${t}.${body}`).digest("hex") : "00";
  const res = await fetch(`${base}/api/billing/webhook`, { method: "POST", headers: { "Content-Type": "application/json", "stripe-signature": `t=${t},v1=${v1}` }, body });
  return res.status;
}

/** A paid checkout of a donation link; `subscription` makes it a monthly gift. */
function gift(id: string, name: string | null, more: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    object: "checkout.session",
    metadata: { kind: "donation" },
    payment_status: "paid",
    amount_total: 1234,
    currency: "gbp",
    customer_details: { email: "giver@example.com", name: "Card Holder" },
    custom_fields: [{ key: "wallname", type: "text", optional: true, text: { value: name } }],
    ...more,
  };
}

const DONE = "checkout.session.completed";
const wall = (): Promise<SponsorWall> => json<SponsorWall>("", "GET", "/api/sponsors");

try {
  await until(() => log.includes("listening"), "the server");
  const admin = await signIn("admin@example.com");
  const person = await signIn("person@example.com");
  const names = async (): Promise<AdminWallName[]> => (await json<{ names: AdminWallName[] }>(admin, "GET", "/api/admin/wall")).names;
  const byName = async (name: string): Promise<AdminWallName> => (await names()).find((n) => n.name === name) ?? assert.fail(`${name} is not there`);

  await check("a bare wall: no names, the places open", async () => {
    assert.deepEqual(await wall(), { sponsor: null, logos: [], monthly: [], once: [], contact: "sponsor@example.com", donate: true });
  });

  await check("a paid gift's name waits, is emailed to the admin, and is not public", async () => {
    assert.equal(await webhook(DONE, gift("cs_1", "  Ada\u202e  Nkemelu\n")), 200);
    const n = await byName("Ada Nkemelu");
    assert.deepEqual([n.kind, n.status, n.ended], ["once", "waiting", null]);
    assert.deepEqual((await wall()).once, []);
    assert.match(log, /\[mail\] to admin@example\.com: For the sponsor wall: Ada Nkemelu/);
    assert.equal((await json<AdminOverview>(admin, "GET", "/api/admin/overview?days=7")).inbox.names, 1);
  });

  await check("told twice, it is kept once; unpaid, unsigned, unnamed and other checkouts add nothing", async () => {
    await webhook(DONE, gift("cs_1", "Ada Nkemelu"));
    await webhook(DONE, gift("cs_2", "Not Paid", { payment_status: "unpaid" }));
    await webhook(DONE, gift("cs_3", null));
    await webhook(DONE, gift("cs_4", "   "));
    await webhook(DONE, gift("cs_5", "Wrong Field", { custom_fields: [{ key: "other", type: "text", text: { value: "Wrong Field" } }] }));
    await webhook(DONE, gift("cs_6", "x", { custom_fields: null }));
    assert.equal(await webhook(DONE, gift("cs_7", "Forged"), false), 400);
    assert.deepEqual((await names()).map((n) => n.name), ["Ada Nkemelu"]);
  });

  await check("shown, it is on the wall, by name alone", async () => {
    const n = await byName("Ada Nkemelu");
    await json(admin, "PATCH", `/api/admin/wall/${n.id}`, { status: "shown" });
    const w = await wall();
    assert.deepEqual(w.once, ["Ada Nkemelu"]);
    assert.doesNotMatch(JSON.stringify(w), /1234|gbp|cs_1|giver@|Card Holder/i);
  });

  await check("a monthly gift is among the monthly names until it stops, and back when it runs again", async () => {
    await webhook(DONE, gift("cs_8", "Bo Marlowe", { mode: "subscription", subscription: "sub_1" }));
    await json(admin, "PATCH", `/api/admin/wall/cs_8`, { status: "shown" });
    assert.deepEqual((await wall()).monthly, ["Bo Marlowe"]);
    await webhook("customer.subscription.updated", { id: "sub_1", status: "past_due" });
    assert.deepEqual((await wall()).monthly, ["Bo Marlowe"], "a late payment does not move it");
    await webhook("customer.subscription.updated", { id: "sub_1", status: "unpaid" });
    assert.deepEqual((await wall()).once, ["Ada Nkemelu", "Bo Marlowe"]);
    await webhook("customer.subscription.updated", { id: "sub_1", status: "active" });
    assert.deepEqual((await wall()).monthly, ["Bo Marlowe"]);
    await webhook("customer.subscription.deleted", { id: "sub_1", status: "canceled" });
    assert.deepEqual([(await wall()).monthly, (await wall()).once], [[], ["Ada Nkemelu", "Bo Marlowe"]]);
    assert.ok((await byName("Bo Marlowe")).ended);
  });

  await check("a monthly gift gives nobody Rodeo Plus", async () => {
    const me = await json<{ user: { plan: string } }>(person, "GET", "/api/me");
    assert.equal(me.user.plan, "free");
  });

  await check("an admin adds, rewords, moves, hides and deletes names", async () => {
    await json(admin, "POST", "/api/admin/wall", { name: "Cleo's Workshop", kind: "month" });
    assert.deepEqual((await wall()).monthly, ["Cleo's Workshop"]);
    const { id } = await byName("Cleo's Workshop");
    await json(admin, "PATCH", `/api/admin/wall/${id}`, { name: "Cleo", kind: "once" });
    assert.deepEqual((await wall()).once, ["Ada Nkemelu", "Bo Marlowe", "Cleo"]);
    await json(admin, "PATCH", `/api/admin/wall/${id}`, { status: "hidden" });
    assert.deepEqual((await wall()).once, ["Ada Nkemelu", "Bo Marlowe"]);
    await json(admin, "DELETE", `/api/admin/wall/${id}`);
    assert.equal((await call(admin, "PATCH", `/api/admin/wall/${id}`, { status: "shown" })).status, 404);
    for (const body of [{ name: " ", kind: "once" }, { name: "Dot", kind: "weekly" }]) assert.equal((await call(admin, "POST", "/api/admin/wall", body)).status, 400);
    assert.equal((await call(admin, "PATCH", "/api/admin/wall/cs_1", { status: "loud" })).status, 400);
  });

  await check("only admins see or change the names and the logos", async () => {
    for (const [cookie, status] of [["", 401], [person, 403]] as const) {
      assert.equal((await call(cookie, "GET", "/api/admin/wall")).status, status);
      assert.equal((await call(cookie, "POST", "/api/admin/wall", { name: "Me", kind: "once" })).status, status);
      assert.equal((await call(cookie, "PATCH", "/api/admin/wall/cs_1", { name: "Me" })).status, status);
      assert.equal((await call(cookie, "DELETE", "/api/admin/wall/cs_1")).status, status);
      assert.equal((await call(cookie, "PUT", "/api/admin/sponsor-logos", [])).status, status);
    }
  });

  await check("the website logos: kept in order, on the wall and in the config, checked", async () => {
    const logos = [
      { name: "Hale & Pike", url: "https://example.com/hale", image: "https://example.com/hale-white.svg", imageLight: "https://example.com/hale-black.svg" },
      { name: "Fieldwork", url: "https://example.com/field", image: "https://example.com/field.svg", imageLight: null },
    ];
    await json(admin, "PUT", "/api/admin/sponsor-logos", logos);
    assert.deepEqual((await wall()).logos, logos);
    assert.deepEqual((await json<ServerConfig>("", "GET", "/api/config")).sponsorLogos, logos);
    for (const bad of [{}, [{ name: "No link", image: logos[0].image }], [{ ...logos[0], image: "javascript:alert(1)" }], [{ ...logos[0], imageLight: "data:x" }]]) {
      assert.equal((await call(admin, "PUT", "/api/admin/sponsor-logos", bad)).status, 400);
    }
    assert.deepEqual((await wall()).logos, logos, "a refused list changes nothing");
  });

  await check("the main sponsor keeps a logo for each theme; one picture alone serves both", async () => {
    const s = { id: "s1", name: "Northlight Renders", text: "Cloud rendering", url: "https://example.com/", image: "https://example.com/w.svg", imageLight: "https://example.com/b.svg", cta: "Visit", strip: false };
    await json(admin, "PUT", "/api/admin/sponsor", s);
    assert.deepEqual((await wall()).sponsor, s);
    await json(admin, "PUT", "/api/admin/sponsor", { ...s, image: null });
    assert.deepEqual((await wall()).sponsor, { ...s, image: "https://example.com/b.svg", imageLight: null });
    await json(admin, "PUT", "/api/admin/sponsor", null);
    assert.equal((await wall()).sponsor, null);
  });

  await check("each step is in the admin log", async () => {
    const { entries } = await json<{ entries: { action: string }[] }>(admin, "GET", "/api/admin/log");
    const actions = new Set(entries.map((e) => e.action));
    for (const a of ["wall.add", "wall.show", "wall.hide", "wall.edit", "wall.delete", "sponsor.logos"]) assert.ok(actions.has(a), a);
  });
} finally {
  child.kill();
  await new Promise((r) => (child.exitCode === null ? child.once("exit", r) : r(null)));
  rmSync(data, { recursive: true, force: true });
}

console.log(failures === 0 ? "sponsor wall: all ok" : `sponsor wall: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
