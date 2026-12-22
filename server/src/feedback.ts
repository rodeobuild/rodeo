// Bug reports and feature requests: anyone can send one (POST /api/feedback, signed in or not,
// rate limited by address); admins read them in the editor (Help > Feedback Inbox…), mark them
// done and delete them. With SMTP set up, each report is also emailed to ADMIN_EMAILS, with
// Reply-To set to the sender's address when they gave one.
//
// A report can carry diagnostics (the browser, GPU, what the editor said just before) and, when
// the sender leaves them on, a screenshot and the file it is about. Those follow the report: its
// answer gives a token good for an hour, the screenshot goes in one PUT and the file in parts
// (PUT /api/feedback/:id/file?offset=n, as uploads.ts takes drawings), so a large drawing gets
// past Cloudflare's 100 MB a request without the sender having to sign in. What is on its way is
// kept on disk (DATA_DIR/feedback-uploads, which a restart leaves alone, unlike DATA_DIR/tmp), so a
// file still arriving when the server is redeployed carries on from where it got to. A file that
// stops coming part way is kept as far as it came, an hour after its last part: the start of a file
// often says enough about it. Attachments are kept for 90 days, and all of them together at most
// FEEDBACK_FILES_MAX; past that a report goes without its file. Admins, or a script with
// REPORTS_TOKEN (server/scripts/feedback.ts), fetch them from /api/admin/feedback/:id/screenshot
// and /file, which says X-File-Partial when the file is partial.
//
// A report sent from the card after a file would not open names the file and the error, and is
// filed under a group of the same failure (web/src/platform/failures.ts). Its sender, when they
// gave an email, waits to hear that it opens; once it is fixed an admin tells everyone waiting on
// that failure in one go (POST /api/admin/feedback/notify), which marks the group's reports done.

import { createWriteStream, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { readdir, readFile, rm, stat, truncate, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeWebReadableStream } from "node:stream/web";
import type { Context, Hono } from "hono";
import { failureGroup, fileKind } from "../../web/src/platform/failures.ts";
import {
  FEEDBACK_CONTEXT_KEYS,
  type Feedback,
  type FeedbackContext,
  type FeedbackDiagnostics,
  type FeedbackFailure,
  type FeedbackFileState,
  type FeedbackKind,
  type FeedbackNotified,
  type FeedbackSent,
  type ReportValue,
} from "../../web/src/platform/protocol.ts";
import { logAdmin } from "./adminLog.ts";
import { allowed, clientIp, currentUser, isAdmin, normalizeEmail, requireUser, type UserRow } from "./auth.ts";
import { blobPath, blobSize, commitBlob, headBytes, receiveBody } from "./blobs.ts";
import { config } from "./config.ts";
import { all, get, run } from "./db.ts";
import { readJson } from "./http.ts";
import { sendMail } from "./mail.ts";
import { cleanBody, cleanLine, DAY, fail, fileStream, formatBytes, HOUR, inMs, MB, newId, newToken, nowIso, safeEqual } from "./util.ts";

const KINDS: readonly FeedbackKind[] = ["bug", "idea", "other"];
const KIND_LABEL: Record<FeedbackKind, string> = { bug: "Bug report", idea: "Feature request", other: "Feedback" };
const MAX_MESSAGE = 4000;
/** the inbox shows at most this many reports */
const LISTED = 500;
const MAX_SCREENSHOT = 8 * MB;
/** the largest part of a file taken in one request: under what Cloudflare lets through */
const MAX_PART = 64 * MB;
/** screenshots and files are deleted this long after the report came */
const KEEP_ATTACHMENTS = 90 * DAY;
/** how long after its last part an attachment may still arrive */
const PENDING_FOR = HOUR;

const SELECT = `SELECT f.id, f.kind, f.message, f.email, f.context_json, f.diagnostics_json, f.status, f.created_at,
  f.screenshot_blob, f.file_blob, f.file_name, f.file_size, f.file_received, f.failure_file, f.failure, f.failure_group,
  f.notified_at, u.name AS user_name
  FROM feedback f LEFT JOIN users u ON u.id = f.user_id`;
/** a notice to everyone waiting on a failure: its subject and text at most */
const MAX_NOTICE_SUBJECT = 200;
const MAX_NOTICE_TEXT = 4000;

interface FeedbackRow {
  id: string;
  kind: string;
  message: string;
  email: string | null;
  context_json: string;
  diagnostics_json: string | null;
  status: string;
  created_at: string;
  screenshot_blob: string | null;
  file_blob: string | null;
  file_name: string | null;
  file_size: number | null;
  file_received: number;
  failure_file: string | null;
  failure: string | null;
  failure_group: string | null;
  notified_at: string | null;
  user_name: string | null;
}

/** What may still arrive for a report just sent, and the token that lets it. */
interface Pending {
  readonly token: string;
  touched: number;
  screenshot: boolean;
  /** `size` is what has arrived, as last read from the part file's length on disk */
  file: { readonly tmp: string; readonly total: number; size: number; busy: boolean } | null;
}

const pending = new Map<string, Pending>();

/**
 * Where a report's file waits while its parts arrive (<id>.part), with what may still come and its
 * token (<id>.json). Not DATA_DIR/tmp, which start-up empties: a file part way there when the server
 * restarts carries on with the new one, and through a deploy the old server and the new one read
 * the same files.
 */
function uploadsDir(): string {
  return join(config.dataDir, "feedback-uploads");
}

function partPath(id: string): string {
  return join(uploadsDir(), `${id}.part`);
}

function statePath(id: string): string {
  return join(uploadsDir(), `${id}.json`);
}

/** Writes down what may still arrive for `id`, so another server (a restart, a deploy) can take it. */
async function keepPending(id: string, p: Pending): Promise<void> {
  await writeFile(statePath(id), JSON.stringify({ token: p.token, screenshot: p.screenshot, total: p.file?.total ?? null }));
}

/** A pending report as the state file on disk says it, or null when there is none (or it is unreadable). */
function pendingFrom(id: string, text: string): Pending | null {
  try {
    const s = JSON.parse(text) as { token?: unknown; screenshot?: unknown; total?: unknown };
    if (typeof s.token !== "string") return null;
    const total = typeof s.total === "number" && s.total > 0 ? s.total : null;
    return { token: s.token, touched: Date.now(), screenshot: s.screenshot === true, file: total ? { tmp: partPath(id), total, size: 0, busy: false } : null };
  } catch {
    return null;
  }
}

/** What has arrived of a file: the part file's length (none yet: 0). */
async function arrived(tmp: string): Promise<number> {
  try {
    return (await stat(tmp)).size;
  } catch {
    return 0;
  }
}

/** What may still arrive for `id`: held here, or written down by this server or another before. */
async function pendingOf(id: string): Promise<Pending | undefined> {
  const held = pending.get(id);
  if (held) return held;
  if (!/^[\w-]+$/.test(id)) return undefined;
  const p = await readFile(statePath(id), "utf8").then((t) => pendingFrom(id, t), () => null);
  if (!p) return undefined;
  pending.set(id, p);
  return p;
}

/** At start-up: the reports whose attachments were on their way when the server last stopped. */
function restorePending(): void {
  mkdirSync(uploadsDir(), { recursive: true });
  for (const name of readdirSync(uploadsDir())) {
    if (!name.endsWith(".json")) continue;
    const id = name.slice(0, -5);
    let text = "";
    try {
      text = readFileSync(statePath(id), "utf8");
    } catch {
      continue;
    }
    const p = pendingFrom(id, text);
    if (p) pending.set(id, p);
  }
}

function parseKind(v: unknown): FeedbackKind {
  if (!KINDS.includes(v as FeedbackKind)) fail(400, "kind must be bug, idea or other");
  return v as FeedbackKind;
}

/** The known details only, each one line and short. */
function parseContext(v: unknown): FeedbackContext {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return {};
  const raw = v as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const key of FEEDBACK_CONTEXT_KEYS) {
    const value = cleanLine(raw[key], 300);
    if (value) out[key] = value;
  }
  return out;
}

/** A flat record of short values: at most 40 of them, each key a word. */
function parseValues(v: unknown): Record<string, ReportValue> | undefined {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return undefined;
  const out: Record<string, ReportValue> = {};
  for (const [key, value] of Object.entries(v).slice(0, 40)) {
    if (!/^[A-Za-z0-9_]{1,40}$/.test(key)) continue;
    if (typeof value === "string") out[key] = cleanLine(value, 300);
    else if ((typeof value === "number" && Number.isFinite(value)) || typeof value === "boolean" || value === null) out[key] = value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function parseDiagnostics(v: unknown): FeedbackDiagnostics | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const raw = v as Record<string, unknown>;
  const trail = Array.isArray(raw.trail) ? raw.trail.slice(-60).map((t) => cleanLine(t, 400)).filter(Boolean) : [];
  const out: FeedbackDiagnostics = {
    env: parseValues(raw.env),
    workspace: parseValues(raw.workspace),
    ...(trail.length > 0 ? { trail } : {}),
  };
  return out.env || out.workspace || out.trail ? out : null;
}

/** A file's name as it can be kept and offered for download: no folders, no control characters. */
function cleanFileName(v: unknown): string {
  const name = cleanLine(v, 200).replace(/[\\/:*?"<>|]+/g, "-");
  return name || "file";
}

/** The file that would not open and what the person was told, or null when the report is about something else. */
function parseFailure(v: unknown): FeedbackFailure | null {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const raw = v as Record<string, unknown>;
  const file = cleanFileName(raw.file);
  const error = cleanLine(raw.error, 400);
  return error ? { file, error } : null;
}

/**
 * Where a report's file is. A kept file whose bytes are fewer than it was said to be is partial:
 * it stopped coming, and what came was kept (keepWhatCame).
 */
function fileOut(r: FeedbackRow): Feedback["file"] {
  if (r.file_name === null) return null;
  const size = r.file_size ?? 0;
  const received = Math.min(r.file_received, size);
  const state: FeedbackFileState = r.file_blob ? (received < size ? "partial" : "whole") : pending.get(r.id)?.file ? "arriving" : "gone";
  return { name: r.file_name, size, received, state };
}

/** The name a partial file is downloaded under: "plan (partial).dwg". */
function partialName(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? `${name.slice(0, dot)} (partial)${name.slice(dot)}` : `${name} (partial)`;
}

function feedbackOut(r: FeedbackRow): Feedback {
  const diagnostics = r.diagnostics_json ? (JSON.parse(r.diagnostics_json) as FeedbackDiagnostics) : null;
  return {
    id: r.id,
    kind: KINDS.includes(r.kind as FeedbackKind) ? (r.kind as FeedbackKind) : "other",
    message: r.message,
    email: r.email,
    context: JSON.parse(r.context_json) as FeedbackContext,
    ...(diagnostics ? { diagnostics } : {}),
    userName: r.user_name,
    status: r.status === "done" ? "done" : "new",
    createdAt: r.created_at,
    screenshot: r.screenshot_blob !== null,
    file: fileOut(r),
    failure: r.failure !== null && r.failure_group !== null ? { file: r.failure_file ?? "file", error: r.failure, group: r.failure_group } : null,
    notifiedAt: r.notified_at,
  };
}

/**
 * Files the reports sent from the card after a failed open before reports named their failure
 * (their details say "VWX, 2.1 MB, didn't come in: <error>"), so the people who sent them can
 * be told too. Runs at start-up; a report filed once is not looked at again.
 */
export function backfillFailures(): void {
  const rows = all<{ id: string; context_json: string; file_name: string | null; message: string }>(
    "SELECT id, context_json, file_name, message FROM feedback WHERE failure IS NULL AND context_json LIKE ?",
    "%didn't come in: %",
  );
  for (const r of rows) {
    const said = (JSON.parse(r.context_json) as FeedbackContext).file ?? "";
    const at = said.indexOf("didn't come in: ");
    if (at < 0) continue;
    const kind = said.split(",", 1)[0]?.trim() || "file";
    const named = /^Didn't come in: (.+) \(no description\)$/.exec(r.message)?.[1];
    const file = r.file_name ?? named ?? `a ${kind} file`;
    const error = said.slice(at + "didn't come in: ".length).trim();
    if (!error) continue;
    run("UPDATE feedback SET failure_file = ?, failure = ?, failure_group = ? WHERE id = ?", file, error, failureGroup(kind, error), r.id);
  }
}

/** Emails a new report to the admins; a failure is logged, since the report is already saved. */
function notifyAdmins(
  kind: FeedbackKind,
  message: string,
  email: string | null,
  from: string | null,
  context: FeedbackContext,
  diagnostics: FeedbackDiagnostics | null,
  attached: string[],
): void {
  if (!config.smtpUrl || config.admins.size === 0) return;
  const firstLine = message.split("\n", 1)[0] ?? "";
  const subject = `Rodeo ${KIND_LABEL[kind].toLowerCase()}: ${firstLine.length > 60 ? `${firstLine.slice(0, 57)}…` : firstLine}`;
  const details = Object.entries(context).map(([k, v]) => `${k}: ${v}`);
  const env = Object.entries(diagnostics?.env ?? {}).map(([k, v]) => `${k}: ${String(v)}`);
  const trail = diagnostics?.trail?.slice(-15) ?? [];
  const text = [
    message,
    "",
    "—",
    `From: ${from ?? "someone not signed in"}${email ? ` <${email}>` : ""}`,
    ...details,
    ...(attached.length > 0 ? ["", `Sent with ${attached.join(" and ")} (arriving now).`] : []),
    ...(env.length > 0 ? ["", ...env] : []),
    ...(trail.length > 0 ? ["", "Just before:", ...trail.map((t) => `  ${t}`)] : []),
    "",
    `Every report is in the editor under Help > Feedback Inbox… (${config.publicUrl}).`,
  ].join("\n");
  for (const to of config.admins) {
    sendMail(to, subject, text, email ?? undefined).catch((err: unknown) => console.error(`[feedback] could not email ${to}:`, err));
  }
}

/**
 * An admin signed in, or a script with REPORTS_TOKEN. Gives the admin's row when there is one, for
 * the admin log; null for a script with no admin signed in.
 */
function requireReader(c: Context): UserRow | null {
  const auth = c.req.header("authorization") ?? "";
  const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
  if (token && config.reportsToken && safeEqual(token, config.reportsToken)) {
    const user = currentUser(c);
    return user && isAdmin(user) ? user : null;
  }
  const user = requireUser(c);
  if (!isAdmin(user)) fail(403, "Only admins can read feedback", "forbidden");
  return user;
}

/** The report's attachments still to come, for the sender holding its token. */
async function ownPending(c: Context): Promise<{ id: string; p: Pending }> {
  const id = c.req.param("id") ?? "";
  const p = await pendingOf(id);
  const token = c.req.header("x-feedback-token") ?? "";
  if (!p || !token || !safeEqual(token, p.token)) fail(404, "That report no longer takes attachments", "not_found");
  p.touched = Date.now();
  return { id, p };
}

/** Nothing more is to come for `id`: forgets it, here and on disk. */
async function settled(id: string): Promise<void> {
  pending.delete(id);
  await rm(statePath(id), { force: true });
}

/** What files sent with reports take now, kept (a partial one what came of it) and on their way. */
function filesStored(): number {
  const kept = get<{ n: number }>("SELECT COALESCE(SUM(MIN(file_size, file_received)), 0) AS n FROM feedback WHERE file_blob IS NOT NULL")?.n ?? 0;
  let coming = 0;
  for (const p of pending.values()) coming += p.file?.total ?? 0;
  return kept + coming;
}

/** Why a report can't bring a file of `size` bytes, or null when it can. */
function fileRefusal(size: number): string | null {
  if (size > config.maxUploadBytes) return `The file is larger than the ${formatBytes(config.maxUploadBytes)} a report can bring`;
  if (filesStored() + size > config.feedbackFilesMax) return "We can't take more files with reports just now";
  return null;
}

async function dropPending(id: string): Promise<void> {
  pending.delete(id);
  await rm(statePath(id), { force: true });
  await rm(partPath(id), { force: true });
}

/**
 * A report's attachments stopped coming: the bytes of its file that came are kept as its file,
 * partial (file_received below file_size says so), and nothing more is taken for it.
 */
async function keepWhatCame(id: string): Promise<void> {
  const total = pending.get(id)?.file?.total;
  pending.delete(id);
  await rm(statePath(id), { force: true });
  // the file on disk says how far it got: another server may have taken parts since (a deploy)
  const tmp = partPath(id);
  const size = await arrived(tmp);
  if (size === 0) {
    await rm(tmp, { force: true });
    return;
  }
  try {
    const blob = await commitBlob({ tmp });
    // the report may have been deleted meanwhile
    if (run("UPDATE feedback SET file_blob = ?, file_received = ? WHERE id = ? AND file_blob IS NULL", blob, size, id) === 0) await removeBlobs(blob);
    else console.log(`[feedback] report ${id}: its file stopped at ${formatBytes(size)}${total ? ` of ${formatBytes(total)}` : ""}; what came is kept`);
  } catch (e) {
    console.error(`[feedback] could not keep what came of report ${id}'s file:`, e);
    await rm(tmp, { force: true });
  }
}

async function removeBlobs(...ids: (string | null)[]): Promise<void> {
  for (const id of ids) if (id) await rm(blobPath(id), { force: true });
}

/**
 * Keeps what came of files that stopped arriving, and deletes the attachments of reports older
 * than 90 days, partial files too (housekeeping). `now` is for tests.
 */
export async function sweepFeedback(now = Date.now()): Promise<void> {
  const stale = now - PENDING_FOR;
  for (const [id, p] of pending) if (!p.file?.busy && p.touched < stale) await keepWhatCame(id);
  // left on disk by a server that stopped (a deploy) and not asked for since: by when they last changed
  for (const name of await readdir(uploadsDir()).catch(() => [] as string[])) {
    const id = name.replace(/\.(json|part)$/, "");
    if (id === name || pending.has(id)) continue;
    const changed = await stat(join(uploadsDir(), name)).then((s) => s.mtimeMs, () => 0);
    if (changed < stale) await keepWhatCame(id);
  }
  const old = all<{ id: string; screenshot_blob: string | null; file_blob: string | null }>(
    "SELECT id, screenshot_blob, file_blob FROM feedback WHERE created_at <= ? AND (screenshot_blob IS NOT NULL OR file_blob IS NOT NULL)",
    new Date(now - KEEP_ATTACHMENTS).toISOString(),
  );
  for (const r of old) {
    run("UPDATE feedback SET screenshot_blob = NULL, file_blob = NULL WHERE id = ?", r.id);
    await removeBlobs(r.screenshot_blob, r.file_blob);
  }
}

/** The kind of picture a screenshot is, from its first bytes; null when it is neither. */
function pictureType(head: Buffer): string | null {
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "image/jpeg";
  if (head.subarray(0, 4).toString("latin1") === "\x89PNG") return "image/png";
  return null;
}

export function registerFeedback(app: Hono): void {
  backfillFailures();
  restorePending();
  app.post("/api/feedback", async (c) => {
    const body = await readJson(c, 160 * 1024);
    const user = currentUser(c);
    if (!allowed(`feedback:${clientIp(c)}`, 10, HOUR) || (user && !allowed(`feedback-user:${user.id}`, 10, HOUR))) {
      fail(429, "That's a lot of reports in an hour. Try again later.", "rate_limited");
    }
    // a field people never see, which form-filling bots do: their report is dropped quietly
    if (cleanLine(body.website, 10)) return c.json({ ok: true }, 201);
    const kind = parseKind(body.kind);
    const message = cleanBody(body.message, MAX_MESSAGE).replace(/\n{3,}/g, "\n\n");
    if (message.length < 3) fail(400, "Write a few words about it first");
    let email: string | null = null;
    if (body.email !== undefined && body.email !== null && body.email !== "") {
      email = normalizeEmail(body.email);
      if (!email) fail(400, "Enter a valid email address, or leave it empty");
    }
    const context = parseContext(body.context);
    const diagnostics = parseDiagnostics(body.diagnostics);
    const failure = parseFailure(body.failure);

    const attach = typeof body.attach === "object" && body.attach !== null ? (body.attach as Record<string, unknown>) : {};
    const screenshot = attach.screenshot === true;
    const fileIn = typeof attach.file === "object" && attach.file !== null ? (attach.file as Record<string, unknown>) : null;
    const fileSize = Number(fileIn?.size);
    const wantsFile = fileIn !== null && Number.isSafeInteger(fileSize) && fileSize > 0;
    const fileRefused = wantsFile ? fileRefusal(fileSize) : null;
    const file = wantsFile && !fileRefused ? { name: cleanFileName(fileIn.name), size: fileSize } : null;

    const id = newId();
    run(
      `INSERT INTO feedback (id, kind, message, email, user_id, context_json, diagnostics_json, status, created_at, file_name, file_size,
         failure_file, failure, failure_group)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?, ?, ?, ?)`,
      id,
      kind,
      message,
      email,
      user?.id ?? null,
      JSON.stringify(context),
      diagnostics ? JSON.stringify(diagnostics) : null,
      nowIso(),
      file?.name ?? null,
      file?.size ?? null,
      failure?.file ?? null,
      failure?.error ?? null,
      failure ? failureGroup(fileKind(failure.file), failure.error) : null,
    );
    let token: string | null = null;
    if (screenshot || file) {
      token = newToken();
      const p: Pending = { token, touched: Date.now(), screenshot, file: file && { tmp: partPath(id), total: file.size, size: 0, busy: false } };
      pending.set(id, p);
      await keepPending(id, p);
    }
    const attached = [...(screenshot ? ["a screenshot"] : []), ...(file ? [`${file.name} (${formatBytes(file.size)})`] : [])];
    notifyAdmins(kind, message, email, user?.name ?? null, context, diagnostics, attached);
    const sent: FeedbackSent & { ok: true } = { ok: true, id, token, fileRefused };
    return c.json(sent, 201);
  });

  app.put("/api/feedback/:id/screenshot", async (c) => {
    const { id, p } = await ownPending(c);
    if (!p.screenshot) fail(409, "This report's screenshot has arrived already", "conflict");
    const got = await receiveBody(c.req.raw, MAX_SCREENSHOT, "The screenshot");
    if (!pictureType(await headBytes(got.tmp, 8))) {
      await rm(got.tmp, { force: true });
      fail(400, "The screenshot must be a JPEG or PNG");
    }
    const blob = await commitBlob(got);
    p.screenshot = false;
    run("UPDATE feedback SET screenshot_blob = ? WHERE id = ?", blob, id);
    if (!p.file) await settled(id);
    else await keepPending(id, p);
    return c.json({ ok: true });
  });

  app.get("/api/feedback/:id/file", async (c) => {
    const { p } = await ownPending(c);
    if (!p.file) fail(404, "This report takes no file", "not_found");
    p.file.size = await arrived(p.file.tmp);
    return c.json({ size: p.file.size, total: p.file.total });
  });

  app.put("/api/feedback/:id/file", async (c) => {
    const { id, p } = await ownPending(c);
    const f = p.file;
    if (!f) fail(404, "This report takes no file", "not_found");
    const offset = Number(c.req.query("offset"));
    if (f.busy) fail(409, "A part of this file is arriving already", "conflict");
    // the file on disk says how far it has got: another server may have taken a part since (a deploy)
    f.size = await arrived(f.tmp);
    if (offset !== f.size) fail(409, `The next part starts at byte ${f.size}`, "offset");
    if (!c.req.raw.body) fail(400, "Nothing was uploaded");
    f.busy = true;
    let got = 0;
    try {
      const body = Readable.fromWeb(c.req.raw.body as unknown as NodeWebReadableStream);
      // a part whose connection went (the proxy gave up on it) is cut off here: the server can't wait on its
      // body for ever, and the next try must not be refused as busy with this one
      c.req.raw.signal.addEventListener("abort", () => body.destroy(new Error("the part was cut off")), { once: true });
      await pipeline(
        body,
        async function* (source) {
          for await (const chunk of source) {
            got += chunk.byteLength;
            if (got > MAX_PART) fail(413, `A part is larger than ${formatBytes(MAX_PART)}`, "too_large");
            if (f.size + got > f.total) fail(400, "The file is longer than it was said to be");
            yield chunk;
          }
        },
        createWriteStream(f.tmp, { flags: "a" }),
      );
      f.size += got;
    } catch (e) {
      // what arrived of this part goes, so it can be sent again from the same offset
      await truncate(f.tmp, f.size).catch(() => undefined);
      throw e;
    } finally {
      f.busy = false;
      p.touched = Date.now();
    }
    if (f.size < f.total) {
      run("UPDATE feedback SET file_received = ? WHERE id = ?", f.size, id);
      return c.json({ size: f.size, total: f.total });
    }
    const blob = await commitBlob({ tmp: f.tmp });
    p.file = null;
    run("UPDATE feedback SET file_blob = ?, file_received = ? WHERE id = ?", blob, f.size, id);
    if (!p.screenshot) await settled(id);
    else await keepPending(id, p);
    return c.json({ size: f.size, total: f.total });
  });

  app.get("/api/admin/feedback", (c) => {
    requireReader(c);
    const rows = all<FeedbackRow>(`${SELECT} ORDER BY f.created_at DESC LIMIT ?`, LISTED);
    return c.json({ feedback: rows.map(feedbackOut) });
  });

  app.get("/api/admin/feedback/:id/screenshot", async (c) => {
    requireReader(c);
    const row = get<{ screenshot_blob: string | null }>("SELECT screenshot_blob FROM feedback WHERE id = ?", c.req.param("id"));
    const size = row?.screenshot_blob ? await blobSize(row.screenshot_blob) : null;
    if (!row?.screenshot_blob || size === null) fail(404, "No screenshot", "not_found");
    const path = blobPath(row.screenshot_blob);
    c.header("Content-Type", pictureType(await headBytes(path, 8)) ?? "application/octet-stream");
    c.header("Content-Length", String(size));
    c.header("Cache-Control", "private, max-age=3600");
    return c.body(fileStream(path));
  });

  // a file that stopped coming part way is served as far as it came: X-File-Partial says so, and
  // X-File-Size how large it was said to be
  app.get("/api/admin/feedback/:id/file", async (c) => {
    requireReader(c);
    const row = get<{ file_blob: string | null; file_name: string | null; file_size: number | null }>(
      "SELECT file_blob, file_name, file_size FROM feedback WHERE id = ?",
      c.req.param("id"),
    );
    const size = row?.file_blob ? await blobSize(row.file_blob) : null;
    if (!row?.file_blob || size === null) fail(404, "No file, or it is still arriving", "not_found");
    const total = row.file_size ?? size;
    const partial = size < total;
    const name = partial ? partialName(row.file_name ?? "file") : (row.file_name ?? "file");
    c.header("Content-Type", "application/octet-stream");
    c.header("Content-Length", String(size));
    c.header("X-File-Size", String(total));
    if (partial) c.header("X-File-Partial", `${size} of ${total} bytes came`);
    c.header("Content-Disposition", `attachment; filename="${name.replace(/[^\x20-\x7e]|"/g, "_")}"; filename*=UTF-8''${encodeURIComponent(name)}`);
    c.header("Cache-Control", "private, no-store");
    return c.body(fileStream(blobPath(row.file_blob)));
  });

  // everyone waiting on a failure is told it is fixed, each about the file they sent, and the
  // failure's reports are marked done; one whose email fails stays waiting, to be told again
  app.post("/api/admin/feedback/notify", async (c) => {
    const admin = requireReader(c);
    const body = await readJson(c, 32 * 1024);
    const group = cleanLine(body.group, 200);
    const subject = cleanLine(body.subject, MAX_NOTICE_SUBJECT);
    const text = cleanBody(body.text, MAX_NOTICE_TEXT);
    if (!group) fail(400, "Say which failure");
    if (!subject || text.length < 3) fail(400, "Write a subject and a message");
    const rows = all<FeedbackRow>(`${SELECT} WHERE f.failure_group = ? AND f.status = 'new'`, group);
    if (rows.length === 0) fail(404, "No one is waiting on that failure", "not_found");
    // one email to each address, naming every file it sent
    const files = new Map<string, string[]>();
    for (const r of rows) {
      if (!r.email) continue;
      const names = files.get(r.email) ?? [];
      const name = r.failure_file ?? "your file";
      if (!names.includes(name)) names.push(name);
      files.set(r.email, names);
    }
    const now = nowIso();
    const failed: string[] = [];
    let sent = 0;
    for (const [to, names] of files) {
      const named = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : (names[0] ?? "your file");
      try {
        await sendMail(to, subject, text.split("{file}").join(named), admin?.email ?? undefined);
        run("UPDATE feedback SET notified_at = ? WHERE failure_group = ? AND status = 'new' AND email = ?", now, group, to);
        sent++;
      } catch (err) {
        console.error(`[feedback] could not tell ${to} their file opens:`, err);
        failed.push(to);
      }
    }
    // the reports are done, except those whose sender could not be told
    for (const r of rows) if (!r.email || !failed.includes(r.email)) run("UPDATE feedback SET status = 'done' WHERE id = ?", r.id);
    if (admin) logAdmin(admin, "feedback.notify", group, `${sent} told`);
    const after = all<FeedbackRow>(`${SELECT} WHERE f.id IN (${rows.map(() => "?").join(", ")})`, ...rows.map((r) => r.id));
    const out: FeedbackNotified & { ok: true } = { ok: true, sent, failed, feedback: after.map(feedbackOut) };
    return c.json(out);
  });

  app.patch("/api/admin/feedback/:id", async (c) => {
    const admin = requireReader(c);
    const body = await readJson(c);
    if (body.status !== "new" && body.status !== "done") fail(400, "status must be new or done");
    const id = c.req.param("id");
    run("UPDATE feedback SET status = ? WHERE id = ?", body.status, id);
    const row = get<FeedbackRow>(`${SELECT} WHERE f.id = ?`, id);
    if (!row) fail(404, "Report not found", "not_found");
    if (admin) logAdmin(admin, "feedback.status", cleanLine(row.message, 60), row.status);
    return c.json({ feedback: feedbackOut(row) });
  });

  app.delete("/api/admin/feedback/:id", async (c) => {
    const admin = requireReader(c);
    const id = c.req.param("id");
    const row = get<{ message: string; screenshot_blob: string | null; file_blob: string | null }>(
      "SELECT message, screenshot_blob, file_blob FROM feedback WHERE id = ?",
      id,
    );
    if (!row || run("DELETE FROM feedback WHERE id = ?", id) === 0) fail(404, "Report not found", "not_found");
    if (admin) logAdmin(admin, "feedback.delete", cleanLine(row.message, 60));
    await dropPending(id);
    await removeBlobs(row.screenshot_blob, row.file_blob);
    return c.json({ ok: true });
  });
}
