// Tests for the forum's emails and unsubscribe links (src/forumMail.ts): node scripts/forum-mail-test.ts
// In-process, with its own empty database. Cloudflare's mail API is a fake HTTP server here that
// records each email and refuses one address, so the tests can read who was sent what.

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dataDir = mkdtempSync(join(tmpdir(), "rodeo-forum-mail-"));

// The config reads these once, when it is first imported, so they are set before any import below.
process.env.DATA_DIR = dataDir;
process.env.PUBLIC_URL = "https://rodeo.test";
process.env.ADMIN_EMAILS = "admin1@rodeo.test, admin2@rodeo.test";
process.env.CLOUDFLARE_ACCOUNT_ID = "test-account";
process.env.CLOUDFLARE_EMAIL_TOKEN = "test-token";
delete process.env.SMTP_URL;

interface Sent {
  to: string;
  subject: string;
  text: string;
}

const sent: Sent[] = [];
const REFUSED = "refused@rodeo.test";

/** A fake mail API: it records each email, and answers a 400 for the refused address (not retried). */
const api = createServer((req: IncomingMessage, res: ServerResponse) => {
  let body = "";
  req.on("data", (chunk: Buffer) => (body += chunk.toString("utf8")));
  req.on("end", () => {
    const m = JSON.parse(body) as { to: string[]; subject: string; text: string };
    const to = m.to[0] ?? "";
    if (to === REFUSED) {
      res.writeHead(400, { "content-type": "application/json" });
      res.end(JSON.stringify({ success: false, errors: [{ code: 1000, message: "refused" }] }));
      return;
    }
    sent.push({ to, subject: m.subject, text: m.text });
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ success: true, result: { message_id: `m${sent.length}` } }));
  });
});
await new Promise<void>((resolve) => api.listen(0, "127.0.0.1", resolve));
const apiPort = (api.address() as { port: number }).port;

const { config } = await import("../src/config.ts");
const { setMailApiBaseForTests } = await import("../src/mail.ts");
setMailApiBaseForTests(`http://127.0.0.1:${apiPort}`);
const { openDatabase, run, get, all } = await import("../src/db.ts");
const { notifyReply, notifyTopic, notifyReport, unwatchByToken } = await import("../src/forumMail.ts");
const { inMs, nowIso } = await import("../src/util.ts");

const db = openDatabase();
const token = () => randomBytes(16).toString("base64url");

// People. alice starts the topic; bob writes the reply; admin1 and admin2 are the team.
const people: [string, string, string, string?][] = [
  ["u-alice", "alice@rodeo.test", "Alice"],
  ["u-bob", "bob@rodeo.test", "Bob"],
  ["u-carol", "carol@rodeo.test", "Carol"], // suspended below
  ["u-dave", "dave@rodeo.test", "Dave"], // emailed 20 minutes ago: gets the reply
  ["u-erin", "erin@rodeo.test", "Erin"], // emailed 5 minutes ago: skipped
  ["u-refused", REFUSED, "Refused"], // the fake API refuses this address
  ["u-admin1", "admin1@rodeo.test", "Admin One"],
  ["u-admin2", "admin2@rodeo.test", "Admin Two"],
];
for (const [id, email, name] of people) {
  run("INSERT INTO users (id, email, name, created_at) VALUES (?, ?, ?, ?)", id, email, name, nowIso());
}
run("UPDATE users SET suspended_at = ? WHERE id = 'u-carol'", nowIso());

run(
  "INSERT INTO forum_topics (id, category, title, slug, author_id, created_at, last_post_at) VALUES (3, 'help', 'Wall thickness', 'wall-thickness', 'u-alice', ?, ?)",
  nowIso(),
  nowIso(),
);
const topicWatchers = ["u-alice", "u-bob", "u-carol", "u-dave", "u-erin", "u-refused", "u-admin1"];
const tokens = new Map<string, string>();
for (const user of topicWatchers) {
  const t = token();
  tokens.set(user, t);
  run("INSERT INTO forum_watches (topic_id, user_id, token, created_at, mailed_at) VALUES (3, ?, ?, ?, ?)", user, t, nowIso(), null);
}
run("UPDATE forum_watches SET mailed_at = ? WHERE user_id = 'u-dave'", inMs(-20 * 60_000));
run("UPDATE forum_watches SET mailed_at = ? WHERE user_id = 'u-erin'", inMs(-5 * 60_000));

function check(name: string, fn: () => void): void {
  fn();
  console.log(`ok  ${name}`);
}

// ---- replies ------------------------------------------------------------------------------------
const replyAt = nowIso();
const erinMailedAt = get<{ mailed_at: string }>("SELECT mailed_at FROM forum_watches WHERE user_id = 'u-erin'")?.mailed_at;
await notifyReply({
  topicId: 3,
  title: "Wall thickness",
  path: "/forum/t/3/wall-thickness?page=1#p-9",
  authorId: "u-bob",
  authorName: "Bob",
  excerpt: "Try 200 mm for the outside walls.",
});

const toList = sent.map((s) => s.to).sort();
check("replies go to the watchers who should get them, and only them", () => {
  // alice (the topic's author), dave (emailed 20 minutes ago) and admin1 get it; the refused
  // address was attempted and refused, so it is not in the sent list
  assert.deepEqual(toList, ["admin1@rodeo.test", "alice@rodeo.test", "dave@rodeo.test"]);
});

check("the reply's author, a suspended account and someone emailed 5 minutes ago get nothing", () => {
  assert.ok(!toList.includes("bob@rodeo.test"));
  assert.ok(!toList.includes("carol@rodeo.test"));
  assert.ok(!toList.includes("erin@rodeo.test"));
});

check("each reply carries the subject and the watcher's own unsubscribe token", () => {
  for (const mail of sent) {
    assert.equal(mail.subject, "New reply: Wall thickness");
    assert.ok(mail.text.startsWith('Bob replied to "Wall thickness":\n\nTry 200 mm for the outside walls.'));
    assert.ok(mail.text.includes("Read it: https://rodeo.test/forum/t/3/wall-thickness?page=1#p-9"));
  }
  for (const [user, email] of [["u-alice", "alice@rodeo.test"], ["u-dave", "dave@rodeo.test"], ["u-admin1", "admin1@rodeo.test"]] as const) {
    const mail = sent.find((s) => s.to === email)!;
    assert.ok(mail.text.includes(`Stop emails about this topic: https://rodeo.test/forum/unwatch?t=${tokens.get(user)}`), `token for ${user}`);
  }
});

check("the emailed watchers are marked with mailed_at; skipped and excluded ones are not", () => {
  const marked = all<{ user_id: string }>("SELECT user_id FROM forum_watches WHERE topic_id = 3 AND mailed_at >= ?", replyAt).map((r) => r.user_id).sort();
  assert.deepEqual(marked, ["u-admin1", "u-alice", "u-dave", "u-refused"]);
  assert.equal(get<{ mailed_at: string }>("SELECT mailed_at FROM forum_watches WHERE user_id = 'u-erin'")?.mailed_at, erinMailedAt);
});

check("a refused address does not stop the others: the three others were sent", () => {
  assert.equal(sent.length, 3);
});

const before = sent.length;
await notifyReply({ topicId: 3, title: "Wall thickness", path: "/forum/t/3/wall-thickness", authorId: "u-bob", authorName: "Bob", excerpt: "Again." });
check("a second reply straight after emails nobody again inside 15 minutes", () => {
  assert.equal(sent.length, before);
});

// ---- the team -----------------------------------------------------------------------------------
const topicStart = sent.length;
await notifyTopic({ topicId: 4, title: "New idea", category: "Ideas", path: "/forum/t/4/new-idea", authorId: "u-admin1", authorName: "Admin One", excerpt: "A thought." });
check("a new topic goes to the team but not to its own author", () => {
  const got = sent.slice(topicStart).map((s) => s.to);
  assert.deepEqual(got, ["admin2@rodeo.test"]);
  assert.equal(sent[sent.length - 1]!.subject, "New topic in Ideas: New idea");
  assert.equal(sent[sent.length - 1]!.text, 'Admin One started "New idea":\n\nA thought.\n\nhttps://rodeo.test/forum/t/4/new-idea');
});

const topicStart2 = sent.length;
await notifyTopic({ topicId: 5, title: "Other", category: "Ideas", path: "/forum/t/5/other", authorId: "u-alice", authorName: "Alice", excerpt: "Hi." });
check("a new topic by a member goes to both admins", () => {
  assert.deepEqual(sent.slice(topicStart2).map((s) => s.to).sort(), ["admin1@rodeo.test", "admin2@rodeo.test"]);
});

const reportStart = sent.length;
await notifyReport({ title: "Wall thickness", path: "/forum/t/3/wall-thickness#p-9", reporterName: "Dave", reason: "Spam", excerpt: "Buy now." });
check("a report goes to both admins with the reports link", () => {
  const got = sent.slice(reportStart);
  assert.deepEqual(got.map((s) => s.to).sort(), ["admin1@rodeo.test", "admin2@rodeo.test"]);
  assert.equal(got[0]!.subject, "Reported post: Wall thickness");
  assert.equal(
    got[0]!.text,
    'Dave reported a post in "Wall thickness":\n\nReason: Spam\n\nBuy now.\n\nhttps://rodeo.test/forum/t/3/wall-thickness#p-9\n\nAll reports: https://rodeo.test/forum/reports',
  );
});

// ---- unwatch links ------------------------------------------------------------------------------
const rowsBefore = get<{ n: number }>("SELECT COUNT(*) AS n FROM forum_watches")!.n;
check("a junk link changes nothing and answers null", () => {
  for (const junk of ["", "short", "has spaces in it at all here", "x".repeat(101), "a".repeat(19), "../../etc/passwd-----------", "'; DROP TABLE forum_watches; --"]) {
    assert.equal(unwatchByToken(junk), null, JSON.stringify(junk));
  }
  assert.equal(get<{ n: number }>("SELECT COUNT(*) AS n FROM forum_watches")!.n, rowsBefore);
});

check("a token nobody holds answers null", () => {
  assert.equal(unwatchByToken(token()), null);
});

check("alice's token deletes exactly her row and answers the topic id", () => {
  assert.equal(unwatchByToken(tokens.get("u-alice")!), 3);
  assert.equal(get<{ n: number }>("SELECT COUNT(*) AS n FROM forum_watches WHERE user_id = 'u-alice'")!.n, 0);
  assert.equal(get<{ n: number }>("SELECT COUNT(*) AS n FROM forum_watches")!.n, rowsBefore - 1);
});

check("the same token a second time answers null", () => {
  assert.equal(unwatchByToken(tokens.get("u-alice")!), null);
});

check("the other watchers are still watching", () => {
  assert.equal(get<{ n: number }>("SELECT COUNT(*) AS n FROM forum_watches WHERE user_id = 'u-bob'")!.n, 1);
});

api.close();
db.close();
rmSync(dataDir, { recursive: true, force: true });
console.log("\nforum mail: all checks passed");
