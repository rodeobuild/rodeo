// node scripts/saves-test.ts — a save or create whose answer was lost is answered again, not stored twice;
// a repeat is not a conflict; a part whose connection dropped does not leave the next try refused as busy.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CloudFile } from "../../web/src/platform/protocol.ts";

const port = 22000 + Math.floor(Math.random() * 1000), base = `http://localhost:${port}`;
const data = mkdtempSync(join(tmpdir(), "rodeo-saves-"));
let log = "", cookie = "";
const requests: ReturnType<typeof request>[] = [];
const child = spawn(process.execPath, ["src/index.ts"], {
  cwd: join(import.meta.dirname, ".."), stdio: ["ignore", "pipe", "pipe"],
  env: { ...process.env, DATA_DIR: data, PORT: String(port), PUBLIC_URL: base, NODE_ENV: "development", SMTP_URL: "", FREE_BYTES: "1000000" },
});
child.stdout.on("data", (b) => (log += b));
child.stderr.on("data", (b) => (log += b));
const exited = once(child, "exit");

async function until(fn: () => boolean): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`timed out\n${log}`);
}
function call(method: string, path: string, body?: BodyInit, headers: Record<string, string> = {}): Promise<Response> {
  return fetch(base + path, { method, body, redirect: "manual", headers: { Cookie: cookie, "X-Requested-With": "openvwx", ...headers } });
}
const KEY1 = "save-key-0001", KEY2 = "save-key-0002", KEY3 = "save-key-0003";
const bytes = new Uint8Array(3000).fill(7);
const other = new Uint8Array(3100).fill(8);

/** a part sent by hand that is cut off after its first bytes, as a proxy gives up on it */
function cutPart(path: string, body: Uint8Array, headers: Record<string, string>): Promise<void> {
  return new Promise((resolve) => {
    const req = request(base + path, { method: "PUT", headers: { Cookie: cookie, "X-Requested-With": "openvwx", "Content-Length": String(body.length), ...headers } }, (res) => res.resume());
    requests.push(req);
    req.on("error", () => resolve());
    req.write(body.subarray(0, 10));
    setTimeout(() => {
      req.destroy();
      resolve();
    }, 150);
  });
}

try {
  await until(() => log.includes("listening"));
  await call("POST", "/api/auth/email", JSON.stringify({ email: "saves-test@example.com" }), { "Content-Type": "application/json" });
  await until(() => /callback\?token=[\w-]+/.test(log));
  cookie = (await call("GET", /(\/api\/auth\/email\/callback\?token=[\w-]+)/.exec(log)![1])).headers.get("set-cookie")!.split(";")[0];

  // 1. a create whose answer was lost, sent again with its key: one drawing
  const created = await call("POST", "/api/files", bytes, { "X-File-Name": "a", "X-Save-Id": KEY1 });
  assert.equal(created.status, 201, await created.clone().text());
  const f = ((await created.json()) as { file: CloudFile }).file;
  const again = await call("POST", "/api/files", bytes, { "X-File-Name": "a", "X-Save-Id": KEY1 });
  assert.equal(again.status, 201);
  assert.equal(((await again.json()) as { file: CloudFile }).file.id, f.id, "a repeated create gives back the drawing it made");
  const list = ((await (await call("GET", "/api/files")).json()) as { files: CloudFile[] }).files;
  assert.equal(list.length, 1, "the repeated create stored no second drawing");

  // 2. a save whose answer was lost: sent again with the same key and its old base, it is not a conflict
  const base0 = f.headVersionId;
  const saved = await call("PUT", `/api/files/${f.id}/content`, other, { "X-Base-Version": base0, "X-Save-Id": KEY2 });
  assert.equal(saved.status, 200, await saved.clone().text());
  const v1 = ((await saved.json()) as { version: { id: string } }).version.id;
  const repeat = await call("PUT", `/api/files/${f.id}/content`, other, { "X-Base-Version": base0, "X-Save-Id": KEY2 });
  assert.equal(repeat.status, 200, "a repeat of a lost save is answered, not refused as a conflict");
  assert.equal(((await repeat.json()) as { version: { id: string } }).version.id, v1, "a repeat gives back the version the first call made");
  const versions = ((await (await call("GET", `/api/files/${f.id}/versions`)).json()) as { versions: { id: string }[] }).versions;
  assert.equal(versions.length, 2, "the repeat stored no second version");

  // 3. a different save on the same old base is still a conflict; a save with no key too
  assert.equal((await call("PUT", `/api/files/${f.id}/content`, other, { "X-Base-Version": base0, "X-Save-Id": KEY3 })).status, 409, "a new save on a stale base is still a conflict");
  assert.equal((await call("PUT", `/api/files/${f.id}/content`, other, { "X-Base-Version": base0 })).status, 409, "a save with no key on a stale base is still a conflict");
  assert.equal((await call("PUT", `/api/files/${f.id}/content`, other, { "X-Save-Id": "bad" })).status, 400, "a key must be a short id");

  // 4. a big save: its upload is used by a call whose answer was lost; the repeat is answered without the upload
  const size = other.length;
  const up = ((await (await call("POST", "/api/uploads", undefined, { "X-Upload-Size": String(size) })).json()) as { id: string }).id;
  assert.equal((await call("PUT", `/api/uploads/${up}?offset=0`, other)).status, 200);
  const bigFirst = await call("PUT", `/api/files/${f.id}/content`, undefined, { "X-Base-Version": v1, "X-Upload-Id": up, "X-Save-Id": "save-big-0001" });
  assert.equal(bigFirst.status, 200, await bigFirst.clone().text());
  const bigRepeat = await call("PUT", `/api/files/${f.id}/content`, undefined, { "X-Base-Version": base0, "X-Upload-Id": up, "X-Save-Id": "save-big-0001" });
  assert.equal(bigRepeat.status, 200, "a repeat of a big save whose upload was used is answered from its version");
  const after = ((await (await call("GET", `/api/files/${f.id}/versions`)).json()) as { versions: unknown[] }).versions;
  assert.equal(after.length, 3, "the big save stored once");

  // 5. a part whose connection drops: the server lets go of it, so the next try is not refused as busy
  const up2 = ((await (await call("POST", "/api/uploads", undefined, { "X-Upload-Size": String(other.length) })).json()) as { id: string }).id;
  await cutPart(`/api/uploads/${up2}?offset=0`, other, { "Content-Type": "application/octet-stream" });
  let sent = 0;
  for (let i = 0; i < 40 && sent !== 200; i++) {
    sent = (await call("PUT", `/api/uploads/${up2}?offset=0`, other)).status;
    if (sent !== 200) await new Promise((r) => setTimeout(r, 50));
  }
  assert.equal(sent, 200, "a part sent again after its connection dropped is taken, not refused as busy");
  assert.equal(((await (await call("GET", `/api/uploads/${up2}`)).json()) as { size: number }).size, other.length);

  // 6. a report's file part, cut off the same way
  const rep = await call("POST", "/api/feedback", JSON.stringify({ kind: "bug", message: "The walls are missing", website: "", attach: { file: { name: "plan.dwg", size: other.length } } }), {
    "Content-Type": "application/json",
    "X-Forwarded-For": "10.9.9.9",
  });
  assert.equal(rep.status, 201, await rep.clone().text());
  const sentRep = (await rep.json()) as { id: string; token: string };
  const rf = `/api/feedback/${sentRep.id}/file`;
  await cutPart(`${rf}?offset=0`, other, { "X-Feedback-Token": sentRep.token, "Content-Type": "application/octet-stream" });
  let got = 0;
  for (let i = 0; i < 40 && got !== 200; i++) {
    got = (await call("PUT", `${rf}?offset=0`, other, { "X-Feedback-Token": sentRep.token })).status;
    if (got !== 200) await new Promise((r) => setTimeout(r, 50));
  }
  assert.equal(got, 200, "a report's part sent again after its connection dropped is taken");

  console.log("save and repeat checks passed");
} finally {
  for (const req of requests) req.destroy();
  child.kill();
  await exited;
  rmSync(data, { recursive: true, force: true });
}
