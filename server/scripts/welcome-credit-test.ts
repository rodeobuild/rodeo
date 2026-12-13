// Tests for the welcome credit's daily cap and what GET /api/config says of it (src/welcome.ts,
// src/admin.ts, src/settings.ts): node scripts/welcome-credit-test.ts
// A real server on a loopback port with its own data folder; accounts sign in through email links.

import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PORT = 19000 + Math.floor(Math.random() * 1000);
const BASE = `http://localhost:${PORT}`;
const data = mkdtempSync(join(tmpdir(), "rodeo-welcome-"));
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
    // a model key turns AI credit on; no request reaches it here
    OPENROUTER_API_KEY: "test-key",
    ANTHROPIC_API_KEY: "",
    AI_CURRENCY: "gbp",
    AI_USD_RATE: "0.5",
    CLIENT_IP_HEADER: "x-test-ip",
  },
  stdio: ["ignore", "pipe", "pipe"],
});
server.stdout?.on("data", (d: Buffer) => (log += d.toString()));
server.stderr?.on("data", (d: Buffer) => (log += d.toString()));

const CHROME_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";

async function call(cookie: string, method: string, path: string, body?: unknown): Promise<Response> {
  return fetch(`${BASE}${path}`, {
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

/** Signs `email` in through an email link (making the account the first time); resolves with the session cookie. */
async function signIn(email: string): Promise<string> {
  const before = log.length;
  assert.equal((await call("", "POST", "/api/auth/email", { email })).status, 200);
  await until(() => /callback\?token=[\w-]+/.test(log.slice(before)), `${email}'s sign-in link`);
  const link = /(\/api\/auth\/email\/callback\?token=[\w-]+)/.exec(log.slice(before))![1];
  const res = await call("", "GET", link);
  assert.equal(res.status, 302);
  return (res.headers.get("set-cookie") ?? "").split(";")[0];
}

/** The welcome credit the server offers a new account today, as GET /api/config says it. */
async function offered(): Promise<number | undefined> {
  return (await json<{ welcomeCredit?: number }>("", "GET", "/api/config")).welcomeCredit;
}

try {
  await until(() => log.includes("listening"), "the server");
  const admin = await signIn("admin@example.com");
  const balance = async (cookie: string): Promise<number> => (await json<{ balance: number }>(cookie, "GET", "/api/ai/credit")).balance;

  // nothing is offered until an admin sets an amount
  assert.equal(await offered(), 0, "no welcome credit set: config says 0");

  // the amount: admins only, and 0 to 50
  const bob = await signIn("bob@example.com");
  assert.equal((await call(bob, "PUT", "/api/admin/settings", { welcomeCredit: 2 })).status, 403, "only admins set it");
  assert.equal((await call(admin, "PUT", "/api/admin/settings", { welcomeCredit: 51 })).status, 400);
  assert.deepEqual(await json(admin, "PUT", "/api/admin/settings", { welcomeCredit: 2 }), { welcomeCredit: 2 });
  assert.equal(await offered(), 2, "config offers the amount while today's cap is not used up");
  assert.equal(await balance(bob), 0, "an account made before the amount was set gets none");

  // the cap: admins only, a whole number, 25 a day unless set
  assert.deepEqual(await json(admin, "GET", "/api/admin/welcome-limit"), { welcomeDailyLimit: 25 });
  assert.equal((await call(admin, "PUT", "/api/admin/welcome-limit", { welcomeDailyLimit: -1 })).status, 400);
  assert.equal((await call(admin, "PUT", "/api/admin/welcome-limit", { welcomeDailyLimit: 2.5 })).status, 400);
  assert.equal((await call(bob, "PUT", "/api/admin/welcome-limit", { welcomeDailyLimit: 2 })).status, 403);

  // the first new account gets the amount, and the cap of 2 leaves room for one more
  const carol = await signIn("carol@example.com");
  assert.equal(await balance(carol), 2, "a new account starts with the welcome credit");
  assert.equal((await json<{ moves: { note?: string }[] }>(carol, "GET", "/api/ai/credit")).moves[0].note, "Welcome credit");
  await signIn("carol@example.com");
  assert.equal(await balance(carol), 2, "signing in again is not a new account, so no second grant");
  assert.deepEqual(await json(admin, "PUT", "/api/admin/welcome-limit", { welcomeDailyLimit: 2 }), { welcomeDailyLimit: 2 });
  assert.equal(await offered(), 2, "one grant of two made today: still offered");

  // the second grant uses up the cap: the next account gets none, and the config says 0
  const dave = await signIn("dave@example.com");
  assert.equal(await balance(dave), 2);
  assert.equal(await offered(), 0, "the cap is used up: config says 0");
  const erin = await signIn("erin@example.com");
  assert.equal(await balance(erin), 0, "past the cap a new account gets no welcome credit");
  assert.equal(await balance(dave), 2, "accounts that had it keep it");

  // a higher cap opens grants again
  assert.deepEqual(await json(admin, "PUT", "/api/admin/welcome-limit", { welcomeDailyLimit: 3 }), { welcomeDailyLimit: 3 });
  assert.equal(await offered(), 2, "the cap is 3 and two grants are made: offered again");
  const frank = await signIn("frank@example.com");
  assert.equal(await balance(frank), 2, "the third grant of the day");
  assert.equal(await offered(), 0);

  // a cap of 0 stops grants at once; the amount itself is kept
  assert.deepEqual(await json(admin, "PUT", "/api/admin/welcome-limit", { welcomeDailyLimit: 0 }), { welcomeDailyLimit: 0 });
  assert.equal(await offered(), 0, "cap 0: nothing offered");
  assert.deepEqual(await json(admin, "GET", "/api/admin/settings"), { welcomeCredit: 2 });

  // an admin's amount of 0 offers nothing, whatever the cap
  assert.deepEqual(await json(admin, "PUT", "/api/admin/welcome-limit", { welcomeDailyLimit: 25 }), { welcomeDailyLimit: 25 });
  assert.equal(await offered(), 2);
  assert.deepEqual(await json(admin, "PUT", "/api/admin/settings", { welcomeCredit: 0 }), { welcomeCredit: 0 });
  assert.equal(await offered(), 0, "amount 0: nothing offered");

  console.log("welcome credit: all checks passed");
} catch (e) {
  console.error(e);
  console.error(log.split("\n").slice(-30).join("\n"));
  process.exitCode = 1;
} finally {
  server.kill();
  rmSync(data, { recursive: true, force: true });
}
