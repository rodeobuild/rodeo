// Tests for feedback with attachments (src/feedback.ts): node scripts/feedback-test.ts
// A real server on a loopback port with its own data folder. Reports are sent signed out, as most
// people send them; an admin signs in through an email link to read them, and a script reads
// them with REPORTS_TOKEN. Files that didn't open are filed by failure, older reports from the
// card too once the server starts again, and everyone waiting on one is told in one go. Last, a
// file that stops coming is kept as far as it came once an hour has passed: that part runs the
// routes in this process, so the sweep can be run as if the hour were up.

import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Hono } from "hono";

const PORT = 18000 + Math.floor(Math.random() * 1000);
const BASE = `http://localhost:${PORT}`;
const MB = 1024 * 1024;
const data = mkdtempSync(join(tmpdir(), "rodeo-feedback-"));
/** the data folder of the routes run in this process */
const local = mkdtempSync(join(tmpdir(), "rodeo-feedback-stale-"));
const HOUR = 3600_000;
const DAY = 24 * HOUR;
let log = "";

function start(): ChildProcess {
  const child = spawn(process.execPath, ["src/index.ts"], {
    cwd: join(import.meta.dirname, ".."),
    env: {
      ...process.env,
      NODE_ENV: "development",
      PORT: String(PORT),
      DATA_DIR: data,
      PUBLIC_URL: BASE,
      REPORTS_TOKEN: "test-token",
      ADMIN_EMAILS: "admin@example.com",
      MAX_UPLOAD_BYTES: String(100 * MB),
      FEEDBACK_FILES_MAX: String(150 * MB),
      SMTP_URL: "",
      MAIL_API_URL: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout?.on("data", (d: Buffer) => (log += d.toString()));
  child.stderr?.on("data", (d: Buffer) => (log += d.toString()));
  return child;
}

let server = start();

let cookie = "";

async function call(method: string, path: string, body?: BodyInit, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(`${BASE}${path}`, {
    method,
    body,
    headers: { "X-Requested-With": "openvwx", ...(cookie ? { Cookie: cookie } : {}), ...headers },
    redirect: "manual",
  });
}

async function until(check: () => boolean | Promise<boolean>, what: string): Promise<void> {
  for (let i = 0; i < 100; i++) {
    if (await check()) return;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`timed out waiting for ${what}\n${log}`);
}

function bytes(n: number, seed: number): Uint8Array {
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) out[i] = (i * 31 + seed) & 255;
  return out;
}

const sha = (b: Uint8Array): string => createHash("sha256").update(b).digest("hex");

/** A tiny JPEG's first bytes, then filler: the server checks only the start. */
const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...bytes(2000, 3)]);

interface Sent {
  id: string;
  token: string | null;
  fileRefused: string | null;
}

async function sendReport(body: Record<string, unknown>, ip: string): Promise<Sent> {
  const res = await call("POST", "/api/feedback", JSON.stringify({ kind: "bug", message: "The walls are missing", email: null, context: null, website: "", ...body }), {
    "Content-Type": "application/json",
    "X-Forwarded-For": ip,
  });
  assert.equal(res.status, 201, await res.clone().text());
  return (await res.json()) as Sent;
}

try {
  await until(() => log.includes("listening"), "the server");

  // ---- a report with diagnostics, a screenshot and a file in parts, signed out ------------
  const file = bytes(20 * MB + 12345, 7);
  const sent = await sendReport(
    {
      context: { browser: "Chrome 140", file: "DWG, 20 MB, came in", nonsense: "dropped" },
      diagnostics: { env: { gpu: "Apple M3", "bad key!": 1, heapMb: 120 }, workspace: { objects: 4 }, trail: ["+1.0s toast (info): Imported 4 objects", 5] },
      attach: { screenshot: true, file: { name: "../site/plan.dwg", size: file.length } },
    },
    "10.0.0.1",
  );
  assert.ok(sent.id && sent.token, "the answer carries the report's id and a token for its attachments");
  assert.equal(sent.fileRefused, null);
  const auth = { "X-Feedback-Token": sent.token! };

  assert.equal((await call("PUT", `/api/feedback/${sent.id}/screenshot`, jpeg, { "X-Feedback-Token": "wrong" })).status, 404, "a wrong token is refused");
  assert.equal((await call("PUT", `/api/feedback/${sent.id}/screenshot`, bytes(100, 1), auth)).status, 400, "only a JPEG or PNG is taken");
  assert.equal((await call("PUT", `/api/feedback/${sent.id}/screenshot`, jpeg, auth)).status, 200);
  assert.equal((await call("PUT", `/api/feedback/${sent.id}/screenshot`, jpeg, auth)).status, 409, "one screenshot");

  const PART = 8 * MB;
  assert.equal((await call("PUT", `/api/feedback/${sent.id}/file?offset=${PART}`, file.subarray(0, PART), auth)).status, 409, "parts come in order");
  for (let at = 0; at < file.length; at += PART) {
    const res = await call("PUT", `/api/feedback/${sent.id}/file?offset=${at}`, file.subarray(at, at + PART), auth);
    assert.equal(res.status, 200, await res.clone().text());
    const { size } = (await res.json()) as { size: number };
    assert.equal(size, Math.min(at + PART, file.length));
  }
  assert.equal((await call("GET", `/api/feedback/${sent.id}/file`, undefined, auth)).status, 404, "a whole file takes no more parts");

  // ---- read as a script (REPORTS_TOKEN) ----------------------------------------------------
  const script = { Authorization: "Bearer test-token" };
  assert.equal((await call("GET", "/api/admin/feedback")).status, 401, "signed out, no token: refused");
  const list = (await (await call("GET", "/api/admin/feedback", undefined, script)).json()) as { feedback: Record<string, unknown>[] };
  const got = list.feedback.find((f) => f.id === sent.id)!;
  assert.equal(got.screenshot, true);
  assert.deepEqual(got.file, { name: "..-site-plan.dwg", size: file.length, received: file.length, state: "whole" }, "the name loses its folders");
  assert.deepEqual(got.context, { browser: "Chrome 140", file: "DWG, 20 MB, came in" });
  assert.deepEqual(got.diagnostics, { env: { gpu: "Apple M3", heapMb: 120 }, workspace: { objects: 4 }, trail: ["+1.0s toast (info): Imported 4 objects"] });

  const shot = await call("GET", `/api/admin/feedback/${sent.id}/screenshot`, undefined, script);
  assert.equal(shot.headers.get("content-type"), "image/jpeg");
  assert.equal(sha(new Uint8Array(await shot.arrayBuffer())), sha(jpeg));
  const down = await call("GET", `/api/admin/feedback/${sent.id}/file`, undefined, script);
  assert.equal(down.status, 200);
  assert.match(down.headers.get("content-disposition") ?? "", /attachment; filename="\.\.-site-plan\.dwg"/);
  assert.equal(down.headers.get("x-file-partial"), null, "a whole file isn't called partial");
  assert.equal(down.headers.get("x-file-size"), String(file.length));
  assert.equal(sha(new Uint8Array(await down.arrayBuffer())), sha(file), "the file comes back as it was sent");

  // ---- a file larger than a report can bring, and one past the room left ----------------
  const big = await sendReport({ attach: { screenshot: false, file: { name: "huge.vwx", size: 101 * MB } } }, "10.0.0.2");
  assert.match(big.fileRefused ?? "", /larger than/);
  assert.equal(big.token, null, "nothing to attach, no token");
  const roomy = await sendReport({ attach: { screenshot: false, file: { name: "a.vwx", size: 90 * MB } } }, "10.0.0.3");
  assert.equal(roomy.fileRefused, null);
  const full = await sendReport({ attach: { screenshot: false, file: { name: "b.vwx", size: 50 * MB } } }, "10.0.0.4");
  assert.match(full.fileRefused ?? "", /more files/, "files kept and on their way count against FEEDBACK_FILES_MAX");

  // ---- a file on its way shows how much has arrived; deleting drops it ----------------------
  const part = bytes(MB, 9);
  assert.equal((await call("PUT", `/api/feedback/${roomy.id}/file?offset=0`, part, { "X-Feedback-Token": roomy.token! })).status, 200);
  const later = (await (await call("GET", "/api/admin/feedback", undefined, script)).json()) as { feedback: { id: string; file: unknown }[] };
  assert.deepEqual(later.feedback.find((f) => f.id === roomy.id)!.file, { name: "a.vwx", size: 90 * MB, received: MB, state: "arriving" });
  assert.equal((await call("GET", `/api/admin/feedback/${roomy.id}/file`, undefined, script)).status, 404, "a file still arriving isn't offered");
  assert.ok(readdirSync(join(data, "feedback-uploads")).includes(`${roomy.id}.part`), "what arrived waits outside tmp, which start-up empties");
  assert.equal((await call("DELETE", `/api/admin/feedback/${roomy.id}`, undefined, script)).status, 200);
  assert.ok(!readdirSync(join(data, "feedback-uploads")).some((n) => n.startsWith(roomy.id)), "its part is gone");
  assert.equal((await call("PUT", `/api/feedback/${roomy.id}/file?offset=${MB}`, part, { "X-Feedback-Token": roomy.token! })).status, 404);

  // deleting a whole report removes its blobs
  const blobsBefore = readdirSync(join(data, "blobs"), { recursive: true }).length;
  assert.equal((await call("DELETE", `/api/admin/feedback/${sent.id}`, undefined, script)).status, 200);
  assert.ok(readdirSync(join(data, "blobs"), { recursive: true }).length < blobsBefore, "the screenshot and file are deleted with it");

  // ---- an admin signed in reads them too ---------------------------------------------------
  assert.equal((await call("POST", "/api/auth/email", JSON.stringify({ email: "admin@example.com" }), { "Content-Type": "application/json" })).status, 200);
  await until(() => /callback\?token=\w+/.test(log), "the sign-in link");
  const link = /(\/api\/auth\/email\/callback\?token=[\w-]+)/.exec(log)![1];
  cookie = ((await call("GET", link)).headers.get("set-cookie") ?? "").split(";")[0];
  assert.equal((await call("GET", "/api/admin/feedback")).status, 200);

  // ---- a report with no attachments is as before ---------------------------------------------
  const plain = await sendReport({}, "10.0.0.5");
  assert.equal(plain.token, null);

  // ---- files that didn't open: filed by failure, and everyone waiting told at once ---------
  const OLD = "This file was saved by Vectorworks 2010, which Rodeo can't read yet: save it from Vectorworks 2013 or newer.";
  const failed = async (file: string, error: string, email: string | null, ip: string): Promise<Sent> =>
    sendReport({ message: `Didn't open: ${file}\n\n${error}`, email, failure: { file, error } }, ip);
  const a1 = await failed("Old.vwx", OLD, "a@example.com", "10.0.1.1");
  const a2 = await failed("Barn.vwx", OLD, "a@example.com", "10.0.1.2");
  const b = await failed("Shed.vwx", OLD, "b@example.com", "10.0.1.3");
  const nobody = await failed("Loft.vwx", OLD, null, "10.0.1.4");
  const chunk1 = await failed("Bus.vwx", "bad chunk 2 at 0xad0: truncated", "c@example.com", "10.0.1.5");
  const chunk2 = await failed("Tram.vwx", "bad chunk 3 at 0x9a4: truncated", null, "10.0.1.6");
  // one from before reports named their failure: only its details say so
  const legacy = await sendReport(
    { message: "Didn't come in: Garage.vwx (no description)", email: "g@example.com", context: { file: `VWX, 4.4 MB, didn't come in: ${OLD}` } },
    "10.0.1.7",
  );

  type Row = { id: string; status: string; email: string | null; notifiedAt: string | null; failure: { file: string; error: string; group: string } | null };
  const rowsNow = async (): Promise<Map<string, Row>> =>
    new Map(((await (await call("GET", "/api/admin/feedback", undefined, script)).json()) as { feedback: Row[] }).feedback.map((f) => [f.id, f]));
  let rowsSeen = await rowsNow();
  const OLD_GROUP = `VWX: ${OLD}`;
  assert.deepEqual(rowsSeen.get(a1.id)!.failure, { file: "Old.vwx", error: OLD, group: OLD_GROUP }, "the year is kept in the group");
  assert.equal(rowsSeen.get(chunk1.id)!.failure!.group, "VWX: bad chunk # at 0x#: truncated");
  assert.equal(rowsSeen.get(chunk2.id)!.failure!.group, rowsSeen.get(chunk1.id)!.failure!.group, "numbers and offsets don't split a failure");
  assert.equal(rowsSeen.get(legacy.id)!.failure, null, "an old report isn't filed until the server starts");
  assert.equal(rowsSeen.get(sent.id), undefined);

  // a file part way there when the server stops (a deploy)
  const halfFile = bytes(3 * MB + 5, 11);
  const half = await sendReport({ attach: { screenshot: true, file: { name: "half.dwg", size: halfFile.length } } }, "10.0.1.8");
  const halfAuth = { "X-Feedback-Token": half.token! };
  assert.equal((await call("PUT", `/api/feedback/${half.id}/file?offset=0`, halfFile.subarray(0, 2 * MB), halfAuth)).status, 200);

  // the server starts again: the old report is filed under its failure
  const stopped = new Promise((resolve) => server.once("exit", resolve));
  server.kill();
  await stopped;
  log = "";
  server = start();
  await until(() => log.includes("listening"), "the server again");
  rowsSeen = await rowsNow();
  assert.deepEqual(rowsSeen.get(legacy.id)!.failure, { file: "Garage.vwx", error: OLD, group: OLD_GROUP }, "an old report is filed by its details");

  // ...and the half-sent file carries on with the new server, from where it got to
  assert.deepEqual(await (await call("GET", `/api/feedback/${half.id}/file`, undefined, halfAuth)).json(), { size: 2 * MB, total: halfFile.length }, "what arrived is kept");
  assert.equal((await call("PUT", `/api/feedback/${half.id}/file?offset=0`, halfFile.subarray(0, MB), halfAuth)).status, 409, "it goes on from there");
  assert.equal((await call("PUT", `/api/feedback/${half.id}/file?offset=${2 * MB}`, halfFile.subarray(2 * MB), halfAuth)).status, 200);
  assert.equal((await call("PUT", `/api/feedback/${half.id}/screenshot`, jpeg, halfAuth)).status, 200, "the screenshot it was owed still comes");
  const halfDown = await call("GET", `/api/admin/feedback/${half.id}/file`, undefined, script);
  assert.equal(halfDown.status, 200);
  assert.equal(sha(new Uint8Array(await halfDown.arrayBuffer())), sha(halfFile), "the file is whole, as it was sent");
  assert.ok(!readdirSync(join(data, "feedback-uploads")).some((n) => n.startsWith(half.id)), "nothing of it is left waiting");
  assert.equal((await call("GET", `/api/feedback/${half.id}/file`, undefined, halfAuth)).status, 404, "nor taken any more");

  const notify = (body: Record<string, unknown>, headers: Record<string, string> = {}): Promise<Response> =>
    call("POST", "/api/admin/feedback/notify", JSON.stringify(body), { "Content-Type": "application/json", ...headers });
  const notice = { group: OLD_GROUP, subject: "Your file opens in Rodeo now", text: "Hi,\n\n{file} opens now.\n\nCheers,\nCal" };
  const savedCookie = cookie;
  cookie = "";
  assert.equal((await notify(notice)).status, 401, "only an admin tells them");
  cookie = savedCookie;
  assert.equal((await notify({ ...notice, text: "" })).status, 400, "a notice needs words");
  const told = await notify(notice);
  assert.equal(told.status, 200, await told.clone().text());
  const result = (await told.json()) as { sent: number; failed: string[]; feedback: Row[] };
  assert.equal(result.sent, 3, "one email to each address: a, b and the old report's g");
  assert.deepEqual(result.failed, []);
  assert.match(log, /\[mail\] to a@example\.com: Your file opens in Rodeo now\nHi,\n\nOld\.vwx and Barn\.vwx opens now\./, "an address that sent two files hears of both");
  assert.match(log, /\[mail\] to b@example\.com: [^\n]*\nHi,\n\nShed\.vwx opens now/);
  assert.match(log, /\[mail\] to g@example\.com: [^\n]*\nHi,\n\nGarage\.vwx opens now/);
  assert.doesNotMatch(log, /\[mail\] to c@example\.com/, "another failure's sender isn't told");
  rowsSeen = await rowsNow();
  for (const r of [a1, a2, b, nobody, legacy]) assert.equal(rowsSeen.get(r.id)!.status, "done", "the failure's reports are done");
  for (const r of [a1, a2, b, legacy]) assert.ok(rowsSeen.get(r.id)!.notifiedAt, "and say when their sender was told");
  assert.equal(rowsSeen.get(nobody.id)!.notifiedAt, null, "no email, no one told");
  assert.equal(rowsSeen.get(chunk1.id)!.status, "new", "another failure still waits");
  assert.equal((await notify(notice)).status, 404, "no one waits on it now");

  // ---- a file that stops coming is kept as far as it came, once an hour has passed --------
  // config.ts reads the environment when it is imported, so the src modules load after these lines
  Object.assign(process.env, {
    NODE_ENV: "development",
    DATA_DIR: local,
    PUBLIC_URL: "http://localhost:9999",
    REPORTS_TOKEN: "test-token",
    ADMIN_EMAILS: "admin@example.com",
    MAX_UPLOAD_BYTES: String(10 * MB),
    FEEDBACK_FILES_MAX: String(12 * MB),
    SMTP_URL: "",
    MAIL_API_URL: "",
  });
  const { openDatabase } = await import("../src/db.ts");
  const { onError } = await import("../src/http.ts");
  const { registerFeedback, sweepFeedback } = await import("../src/feedback.ts");
  openDatabase();
  const app = new Hono();
  app.onError(onError);
  registerFeedback(app);
  const here = async (method: string, path: string, body?: BodyInit, headers: Record<string, string> = {}): Promise<Response> =>
    app.request(path, { method, body, headers });
  const reportHere = async (name: string, size: number, ip: string): Promise<Sent> => {
    const res = await here("POST", "/api/feedback", JSON.stringify({ kind: "bug", message: "The roof is missing", attach: { file: { name, size } } }), {
      "Content-Type": "application/json",
      "X-Forwarded-For": ip,
    });
    assert.equal(res.status, 201, await res.clone().text());
    return (await res.json()) as Sent;
  };
  type FileSeen = { name: string; size: number; received: number; state: string } | null;
  const filesHere = async (): Promise<Map<string, FileSeen>> =>
    new Map(((await (await here("GET", "/api/admin/feedback", undefined, script)).json()) as { feedback: { id: string; file: FileSeen }[] }).feedback.map((f) => [f.id, f.file]));

  // two files of four parts each: one stops after two, the other comes whole
  const STEP = MB;
  const stops = bytes(4 * STEP, 11);
  const whole = bytes(4 * STEP, 12);
  const s = await reportHere("roof.dwg", stops.length, "10.0.2.1");
  const w = await reportHere("walls.dwg", whole.length, "10.0.2.2");
  for (let at = 0; at < 2 * STEP; at += STEP) {
    assert.equal((await here("PUT", `/api/feedback/${s.id}/file?offset=${at}`, stops.subarray(at, at + STEP), { "X-Feedback-Token": s.token! })).status, 200);
  }
  for (let at = 0; at < whole.length; at += STEP) {
    assert.equal((await here("PUT", `/api/feedback/${w.id}/file?offset=${at}`, whole.subarray(at, at + STEP), { "X-Feedback-Token": w.token! })).status, 200);
  }
  await sweepFeedback();
  let seen = await filesHere();
  assert.deepEqual(seen.get(s.id), { name: "roof.dwg", size: stops.length, received: 2 * STEP, state: "arriving" }, "within the hour it may still come");
  assert.equal((await here("GET", `/api/admin/feedback/${s.id}/file`, undefined, script)).status, 404);

  // an hour on, what came is the report's file, said to be partial
  await sweepFeedback(Date.now() + 2 * HOUR);
  seen = await filesHere();
  assert.deepEqual(seen.get(s.id), { name: "roof.dwg", size: stops.length, received: 2 * STEP, state: "partial" });
  assert.deepEqual(seen.get(w.id), { name: "walls.dwg", size: whole.length, received: whole.length, state: "whole" }, "a whole file is as it was");
  const partial = await here("GET", `/api/admin/feedback/${s.id}/file`, undefined, script);
  assert.equal(partial.status, 200, await partial.clone().text());
  assert.equal(partial.headers.get("content-length"), String(2 * STEP));
  assert.equal(partial.headers.get("x-file-partial"), `${2 * STEP} of ${stops.length} bytes came`);
  assert.equal(partial.headers.get("x-file-size"), String(stops.length));
  assert.match(partial.headers.get("content-disposition") ?? "", /filename="roof \(partial\)\.dwg"/, "its name says it is partial");
  assert.equal(sha(new Uint8Array(await partial.arrayBuffer())), sha(stops.subarray(0, 2 * STEP)), "the two parts that came, as they were sent");
  assert.equal((await here("PUT", `/api/feedback/${s.id}/file?offset=${2 * STEP}`, stops.subarray(2 * STEP, 3 * STEP), { "X-Feedback-Token": s.token! })).status, 404, "no more parts are taken");
  assert.ok(!readdirSync(join(local, "feedback-uploads")).some((n) => n.startsWith(s.id)), "nothing is left waiting");
  const wholeDown = await here("GET", `/api/admin/feedback/${w.id}/file`, undefined, script);
  assert.equal(wholeDown.headers.get("x-file-partial"), null);
  assert.match(wholeDown.headers.get("content-disposition") ?? "", /filename="walls\.dwg"/);
  assert.equal(sha(new Uint8Array(await wholeDown.arrayBuffer())), sha(whole));

  // a partial file takes room by what came of it: 2 + 4 of 12 MB are kept, so 6 MB more fits
  assert.match((await reportHere("more.dwg", 6 * MB + 1, "10.0.2.3")).fileRefused ?? "", /more files/, "the room is still kept to");
  assert.equal((await reportHere("more.dwg", 6 * MB, "10.0.2.4")).fileRefused, null, "and not counted by what was said to come");

  // 90 days on, a partial file goes like any other
  await sweepFeedback(Date.now() + 91 * DAY);
  seen = await filesHere();
  assert.equal(seen.get(s.id)?.state, "gone");
  assert.equal(seen.get(w.id)?.state, "gone");
  assert.equal((await here("GET", `/api/admin/feedback/${s.id}/file`, undefined, script)).status, 404);
  assert.equal(readdirSync(join(local, "blobs"), { recursive: true, withFileTypes: true }).filter((d) => d.isFile()).length, 0, "their bytes are deleted");

  console.log("feedback tests passed");
} finally {
  server.kill();
  rmSync(data, { recursive: true, force: true });
  rmSync(local, { recursive: true, force: true });
}
