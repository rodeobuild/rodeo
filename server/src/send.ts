// Send a file: WeTransfer for drawings. Someone sends a file the converter reads and gets a link;
// whoever opens the link gets the file in their browser (the editor, with the Work Like look they
// know) or downloads the original bytes. Neither side needs an account. The pages are in
// sendPages.ts and web/src/send; this file holds the rules and the routes (under /api/send).
//
//   POST   /api/send/uploads                 start a part upload {name, size, purpose} → {id}
//   PUT    /api/send/uploads/:id?offset=n    the next part, at byte n → {size, total}
//   GET    /api/send/uploads/:id             how much has arrived → {size, total}
//   POST   /api/send/uploads/:id/finish      make the send {poster?, logo?, password?, brandName?}
//                                            → {send, manageKey}
//   GET    /api/send/mine                    the signed-in sender's sends
//   GET    /api/send/:token                  the send's facts (the link page and the editor)
//   GET    /api/send/:token/content          the bytes; ?kind=download counts a download, else an
//                                            open; a password goes in X-Send-Password
//   GET    /api/send/:token/poster           the picture
//   GET    /api/send/:token/logo             the sender's logo (Rodeo Plus)
//   GET    /api/send/:token/opens            the counts (and the receipts, for the owner on Plus)
//   POST   /api/send/:token/report           report a send; three reports hide it
//   DELETE /api/send/:token                  delete it: the manage key in X-Send-Key, or the owner

import { createHash, randomBytes, scrypt as scryptCallback, timingSafeEqual } from "node:crypto";
import { createWriteStream } from "node:fs";
import { rm, stat, truncate } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import type { ReadableStream as NodeWebReadableStream } from "node:stream/web";
import type { Context, Hono } from "hono";
import { PASSWORD_MAX, PASSWORD_MIN, SEND_TOKEN, extensionOf, sendable } from "../../web/src/send/rules.ts";
import { allowed, clientIp, currentUser, isAdmin, planOf, requireUser, type UserRow } from "./auth.ts";
import { blobPath, commitBlob, headBytes } from "./blobs.ts";
import { config, type SendTier } from "./config.ts";
import { bumpToday } from "./counts.ts";
import { all, get, run, tx } from "./db.ts";
import { readJson } from "./http.ts";
import { sendMail } from "./mail.ts";
import { saveSetting, setting } from "./settings.ts";
import { cleanLine, DAY, fail, fileStream, formatBytes, HOUR, MINUTE, newId, newToken, nowIso, safeEqual, sha256Hex } from "./util.ts";

const scrypt = promisify(scryptCallback) as (password: string, salt: Buffer, keylen: number) => Promise<Buffer>;

/** a part of an upload taken in one request: under what Cloudflare lets through */
const MAX_PART = 64 * 1024 * 1024;
/** what a logo may take: a small picture, PNG, JPEG or WebP */
const LOGO_MAX = 200 * 1024;
/** what a picture of a send may take */
const POSTER_MAX = 2 * 1024 * 1024;
/** wrong passwords tried on one send before it is locked for a while */
const WRONG_MAX = 5;
const WRONG_WINDOW = 10 * MINUTE;
/** reports on one send, each from another address, before it is hidden until an admin looks */
const REPORTS_HIDE = 3;
/** uploads (files and their pictures) one guest address may start in an hour */
const STARTS_AN_HOUR = 60;
/** the largest list of opens the owner is shown */
const OPENS_LISTED = 500;

type Purpose = "file" | "logo" | "poster";

interface Upload {
  /** who started it: a signed-in account (`u:<id>`) or a guest (`g:<sender hash>`) */
  readonly owner: string;
  readonly user: UserRow | null;
  readonly purpose: Purpose;
  readonly name: string;
  readonly tmp: string;
  readonly total: number;
  size: number;
  busy: boolean;
  touched: number;
}

const uploads = new Map<string, Upload>();

export interface SendRow {
  id: string;
  token: string;
  manage_hash: string;
  name: string;
  size: number;
  kind: string;
  blob: string;
  poster_blob: string | null;
  created_at: string;
  expires_at: string;
  user_id: string | null;
  sender_hash: string | null;
  password_hash: string | null;
  brand_name: string | null;
  logo_blob: string | null;
  logo_mime: string | null;
  opens: number;
  downloads: number;
  reports: number;
  hidden: number;
}

// ---- who sends, and what they may ---------------------------------------------------------------

/** Whether the editor's sends are on at all (SEND=off turns them off: every route answers 404). */
function closed(): void {
  if (!config.send.on) fail(404, "Sending files is closed for now.", "closed");
}

/** The day's salt for guests' sender hashes: kept in the settings, new each day, so one guest counts once a day. */
function daySalt(day: string): string {
  const kept = setting<{ day: string; salt: string }>("send_salt");
  if (kept?.day === day) return kept.salt;
  const fresh = { day, salt: newToken() };
  saveSetting("send_salt", fresh);
  return fresh.salt;
}

/**
 * A guest's hash of its address, with today's salt: the same address counts once a day. The browser's
 * name is left out on purpose: it is the sender's to change, and the day's limit would go with it.
 */
function guestHash(c: Context): string {
  const day = nowIso().slice(0, 10);
  return sha256Hex(`${daySalt(day)}\n${clientIp(c)}`).slice(0, 32);
}

/** The start of today (UTC), as the database keeps times. */
function todayStart(): string {
  return `${nowIso().slice(0, 10)}T00:00:00.000Z`;
}

type Who = { kind: "guest" | "free" | "supporter"; user: UserRow | null; tier: SendTier; sender: string };

function whoOf(c: Context, user: UserRow | null): Who {
  if (user) {
    const plus = planOf(user) === "supporter";
    return { kind: plus ? "supporter" : "free", user, tier: plus ? config.send.supporter : config.send.free, sender: `u:${user.id}` };
  }
  const hash = guestHash(c);
  return { kind: "guest", user: null, tier: config.send.guest, sender: `g:${hash}` };
}

/** How many sends this sender has made today. */
function sendsToday(who: Who): number {
  if (who.user) return get<{ n: number }>("SELECT COUNT(*) AS n FROM sends WHERE user_id = ? AND created_at >= ?", who.user.id, todayStart())?.n ?? 0;
  return get<{ n: number }>("SELECT COUNT(*) AS n FROM sends WHERE sender_hash = ? AND created_at >= ?", who.sender.slice(2), todayStart())?.n ?? 0;
}

/** The bytes all the sends take on disk now (every send until it is swept). */
function bytesKept(): number {
  return get<{ n: number | null }>("SELECT SUM(size) AS n FROM sends")?.n ?? 0;
}

/** The bytes the uploads still arriving have promised. */
function bytesArriving(): number {
  let n = 0;
  for (const u of uploads.values()) if (u.purpose === "file") n += u.total;
  return n;
}

function sendTokenOf(raw: string): string {
  if (!SEND_TOKEN.test(raw)) fail(404, "This link has gone.", "gone");
  return raw;
}

/**
 * The send behind a link, unless it is gone, expired or hidden. A signed-in admin still gets a hidden
 * one (pass the request), so a reported file can be looked at before it is put back or deleted.
 */
function liveSend(token: string, c?: Context): SendRow {
  const row = get<SendRow>("SELECT * FROM sends WHERE token = ?", token);
  if (!row || row.expires_at <= nowIso()) fail(404, "This link has gone.", "gone");
  if (row.hidden === 1) {
    const user = c ? currentUser(c) : null;
    if (!user || !isAdmin(user)) fail(404, "This link has gone.", "gone");
  }
  return row;
}

/** The facts the link page and the editor read: nothing that is a secret. */
function factsOf(row: SendRow): Record<string, unknown> {
  return {
    token: row.token,
    name: row.name,
    size: row.size,
    kind: row.kind,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    password: row.password_hash !== null,
    brandName: row.brand_name,
    logo: row.logo_blob !== null,
    poster: row.poster_blob !== null,
    url: `${config.publicUrl}/send/${row.token}`,
  };
}

// ---- passwords ----------------------------------------------------------------------------------

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await scrypt(password, salt, 32);
  return `scrypt$${salt.toString("base64url")}$${key.toString("base64url")}`;
}

async function passwordOk(password: string, stored: string): Promise<boolean> {
  const [kind, salt, key] = stored.split("$");
  if (kind !== "scrypt" || !salt || !key) return false;
  const want = Buffer.from(key, "base64url");
  const got = await scrypt(password, Buffer.from(salt, "base64url"), want.length);
  return got.length === want.length && timingSafeEqual(got, want);
}

/** Wrong passwords tried per send, as their times; a send locked for WRONG_WINDOW after WRONG_MAX. */
const wrong = new Map<string, number[]>();

function lockedOut(id: string): boolean {
  const now = Date.now();
  const times = (wrong.get(id) ?? []).filter((t) => now - t < WRONG_WINDOW);
  wrong.set(id, times);
  return times.length >= WRONG_MAX;
}

// ---- kinds of file the bytes can be -------------------------------------------------------------

/** The image type a picture's first bytes say it is (PNG, JPEG or WebP), or null. SVG is never taken. */
async function pictureType(path: string): Promise<string | null> {
  const head = await headBytes(path, 12);
  if (head.length >= 8 && head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "image/jpeg";
  if (head.length >= 12 && head.subarray(0, 4).toString("latin1") === "RIFF" && head.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  return null;
}

// ---- uploads ------------------------------------------------------------------------------------

async function dropUpload(id: string): Promise<void> {
  const u = uploads.get(id);
  if (!u) return;
  uploads.delete(id);
  await rm(u.tmp, { force: true });
}

/** An upload this sender started, or a 404 (its link is gone or it never started). */
function ownUpload(id: string, who: Who): Upload {
  const u = uploads.get(id);
  if (!u || u.owner !== who.sender) fail(404, "That upload has expired or never started. Try again.", "not_found");
  return u;
}

/** Drops uploads not touched for an hour (housekeeping). */
export async function sweepSendUploads(): Promise<void> {
  const old = Date.now() - HOUR;
  for (const [id, u] of uploads) if (!u.busy && u.touched < old) await dropUpload(id);
}

/** Deletes sends past their days (and their files), as housekeeping does. */
export async function sweepSends(): Promise<number> {
  const gone = all<SendRow>("SELECT * FROM sends WHERE expires_at <= ?", nowIso());
  for (const row of gone) await dropSend(row);
  return gone.length;
}

/** Deletes a send's row and its files. */
export async function dropSend(row: SendRow): Promise<void> {
  run("DELETE FROM sends WHERE id = ?", row.id);
  wrong.delete(row.id);
  for (const b of [row.blob, row.poster_blob, row.logo_blob]) if (b) await rm(blobPath(b), { force: true });
}

/** Deletes every send an account made (account deletion, account.ts). */
export async function removeSendsOf(userId: string): Promise<void> {
  for (const row of all<SendRow>("SELECT * FROM sends WHERE user_id = ?", userId)) await dropSend(row);
}

/** The bytes of a part, streamed into the upload's temp file; refuses past what the upload declared. */
async function takePart(u: Upload, body: ReadableStream<Uint8Array>): Promise<number> {
  let got = 0;
  await pipeline(
    Readable.fromWeb(body as unknown as NodeWebReadableStream),
    async function* (source) {
      for await (const chunk of source) {
        got += chunk.byteLength;
        if (got > MAX_PART) fail(413, `A part is larger than ${formatBytes(MAX_PART)}`, "too_large");
        if (u.size + got > u.total) fail(400, "The upload is longer than its size");
        yield chunk;
      }
    },
    createWriteStream(u.tmp, { flags: "a" }),
  );
  return got;
}

/** The id an upload record is kept under. */
function findId(u: Upload): string {
  for (const [id, v] of uploads) if (v === u) return id;
  return "";
}

/** A complete upload's bytes, or a refusal saying what is missing. */
function completeUpload(u: Upload): void {
  if (u.busy) fail(409, "That upload is still receiving a part", "conflict");
  if (u.size !== u.total) fail(400, `Only ${formatBytes(u.size)} of ${formatBytes(u.total)} has arrived`);
}

// ---- routes -------------------------------------------------------------------------------------

export function registerSend(app: Hono): void {
  app.post("/api/send/uploads", async (c) => {
    closed();
    const user = currentUser(c);
    const who = whoOf(c, user);
    const body = await readJson(c);
    const purpose: Purpose = body.purpose === "logo" || body.purpose === "poster" ? body.purpose : "file";
    const size = Number(body.size);
    if (!Number.isSafeInteger(size) || size <= 0) fail(400, "The size must be the file's size in bytes");
    // a guest's address may start only so many uploads an hour, whatever becomes of them
    if (!user && !allowed(`send:start:${clientIp(c)}`, STARTS_AN_HOUR, HOUR)) fail(429, "Too many uploads from here. Try again in an hour.", "limit");
    if (purpose === "file") {
      if (!config.send.guests && !user) fail(401, "Sign in to send a file", "auth");
      const name = cleanName(body.name);
      if (!sendable(name)) fail(400, "Rodeo can't send this kind of file. Rodeo sends only the kinds it opens.", "kind");
      if (size > who.tier.bytes) fail(413, `A ${who.kind === "guest" ? "guest's" : "free"} send is up to ${formatBytes(who.tier.bytes)}. This one is ${formatBytes(size)}.`, "too_large");
      if (sendsToday(who) >= who.tier.perDay) {
        fail(429, `Only ${who.tier.perDay} sends a day from here. Try again tomorrow.`, "limit");
      }
      if (bytesKept() + bytesArriving() + size > config.send.filesMax) fail(507, "Sends are full for now. Try again later.", "full");
    } else {
      // a picture of a send is made for everyone; a logo is Rodeo Plus's
      if (purpose === "logo" && !user) fail(401, "Sign in to continue", "auth");
      if (purpose === "logo" && who.kind !== "supporter") fail(403, "A logo needs Rodeo Plus", "plan");
      const max = purpose === "logo" ? LOGO_MAX : POSTER_MAX;
      if (size > max) fail(413, `This picture is larger than ${formatBytes(max)}`, "too_large");
    }
    const id = newId();
    const tmp = join(config.tmpDir, `send-${id}`);
    await rm(tmp, { force: true });
    const name = purpose === "file" ? cleanName(body.name) : "";
    const mine = [...uploads.entries()].filter(([, u]) => u.owner === who.sender);
    if (mine.length >= 4) {
      // the oldest goes: an upload abandoned when its page closed
      mine.sort(([, a], [, b]) => a.touched - b.touched);
      await dropUpload(mine[0][0]);
    }
    uploads.set(id, { owner: who.sender, user, purpose, name, tmp, total: size, size: 0, busy: false, touched: Date.now() });
    return c.json({ id }, 201);
  });

  app.get("/api/send/uploads/:id", (c) => {
    closed();
    const u = ownUpload(c.req.param("id"), whoOf(c, currentUser(c)));
    return c.json({ size: u.size, total: u.total });
  });

  app.put("/api/send/uploads/:id", async (c) => {
    closed();
    const u = ownUpload(c.req.param("id"), whoOf(c, currentUser(c)));
    const offset = Number(c.req.query("offset"));
    if (u.busy) fail(409, "A part of this upload is arriving already", "conflict");
    if (offset !== u.size) fail(409, `The next part starts at byte ${u.size}`, "offset");
    if (!c.req.raw.body) fail(400, "Nothing was uploaded");
    u.busy = true;
    u.touched = Date.now();
    try {
      u.size += await takePart(u, c.req.raw.body);
    } catch (e) {
      // what arrived of this part goes, so it can be sent again from the same offset
      await truncate(u.tmp, u.size).catch(() => undefined);
      throw e;
    } finally {
      u.busy = false;
      u.touched = Date.now();
    }
    return c.json({ size: u.size, total: u.total });
  });

  app.post("/api/send/uploads/:id/finish", async (c) => {
    closed();
    const user = currentUser(c);
    const who = whoOf(c, user);
    const file = ownUpload(c.req.param("id"), who);
    if (file.purpose !== "file") fail(400, "Only a file makes a send");
    completeUpload(file);
    const body = await readJson(c);
    const posterId = body.poster ? String(body.poster) : null;
    const logoId = body.logo ? String(body.logo) : null;
    const posterUp = posterId ? ownUpload(posterId, who) : null;
    const logoUp = logoId ? ownUpload(logoId, who) : null;
    const password = typeof body.password === "string" && body.password !== "" ? body.password : null;
    const brand = typeof body.brandName === "string" ? cleanLine(body.brandName, 60) : "";
    if (password !== null && who.kind !== "supporter") fail(403, "A password needs Rodeo Plus", "plan");
    if (password !== null && (password.length < PASSWORD_MIN || password.length > PASSWORD_MAX)) {
      fail(400, `The password must be from ${PASSWORD_MIN} to ${PASSWORD_MAX} characters`, "password");
    }
    if ((brand !== "" || logoUp) && who.kind !== "supporter") fail(403, "Your own logo and name need Rodeo Plus", "plan");
    if (posterUp) {
      completeUpload(posterUp);
      if (posterUp.purpose !== "poster") fail(400, "That picture is not a poster");
    }
    if (logoUp) {
      completeUpload(logoUp);
      if (logoUp.purpose !== "logo") fail(400, "That picture is not a logo");
    }

    // the pictures are checked before anything is kept: PNG, JPEG or WebP only, never SVG
    const posterMime = posterUp ? await pictureType(posterUp.tmp) : null;
    if (posterUp && posterMime === null) fail(400, "A picture must be PNG, JPEG or WebP", "picture");
    const logoMime = logoUp ? await pictureType(logoUp.tmp) : null;
    if (logoUp && logoMime === null) fail(400, "A logo must be PNG, JPEG or WebP", "picture");

    // the send is made in one go: its bytes are kept, then its row; a failure drops what was kept
    const kept: string[] = [];
    let blob: string;
    let posterBlob: string | null = null;
    let logoBlob: string | null = null;
    let passwordHash: string | null = null;
    try {
      if (posterUp) {
        posterBlob = await commitBlob({ tmp: posterUp.tmp });
        kept.push(posterBlob);
      }
      if (logoUp) {
        logoBlob = await commitBlob({ tmp: logoUp.tmp });
        kept.push(logoBlob);
      }
      if (password !== null) passwordHash = await hashPassword(password);
      blob = await commitBlob({ tmp: file.tmp });
      kept.push(blob);
    } catch (e) {
      for (const b of kept) await rm(blobPath(b), { force: true });
      throw e;
    }
    for (const up of [file, posterUp, logoUp]) if (up) uploads.delete(findId(up));
    const name = file.name;
    const size = file.total;
    const manageKey = newToken();
    const created = nowIso();
    const days = who.tier.days;
    const row: SendRow = {
      id: newId(),
      token: newToken(),
      manage_hash: sha256Hex(manageKey),
      name,
      size,
      kind: extensionOf(name),
      blob,
      poster_blob: posterBlob,
      created_at: created,
      expires_at: new Date(Date.parse(created) + days * DAY).toISOString(),
      user_id: user?.id ?? null,
      sender_hash: user ? null : who.sender.slice(2),
      password_hash: passwordHash,
      brand_name: brand === "" ? null : brand,
      logo_blob: logoBlob,
      logo_mime: logoMime,
      opens: 0,
      downloads: 0,
      reports: 0,
      hidden: 0,
    };
    run(
      `INSERT INTO sends (id, token, manage_hash, name, size, kind, blob, poster_blob, created_at, expires_at, user_id, sender_hash,
         password_hash, brand_name, logo_blob, logo_mime, opens, downloads, reports, hidden)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0)`,
      row.id,
      row.token,
      row.manage_hash,
      row.name,
      row.size,
      row.kind,
      row.blob,
      row.poster_blob,
      row.created_at,
      row.expires_at,
      row.user_id,
      row.sender_hash,
      row.password_hash,
      row.brand_name,
      row.logo_blob,
      row.logo_mime,
    );
    bumpToday("send:made");
    return c.json({ send: factsOf(row), manageKey }, 201);
  });

  // the signed-in sender's own sends, the ones still kept
  app.get("/api/send/mine", (c) => {
    closed();
    const user = requireUser(c);
    const rows = all<SendRow>("SELECT * FROM sends WHERE user_id = ? AND expires_at > ? ORDER BY created_at DESC", user.id, nowIso());
    return c.json({
      sends: rows.map((r) => ({
        ...factsOf(r),
        opens: r.opens,
        downloads: r.downloads,
        reports: r.reports,
        hidden: r.hidden === 1,
      })),
    });
  });

  app.get("/api/send/:token", (c) => {
    closed();
    return c.json(factsOf(liveSend(sendTokenOf(c.req.param("token")), c)));
  });

  app.get("/api/send/:token/poster", async (c) => {
    closed();
    const row = liveSend(sendTokenOf(c.req.param("token")), c);
    if (!row.poster_blob) fail(404, "No picture", "not_found");
    return imageResponse(c, row.poster_blob, await pictureType(blobPath(row.poster_blob)));
  });

  app.get("/api/send/:token/logo", async (c) => {
    closed();
    const row = liveSend(sendTokenOf(c.req.param("token")), c);
    if (!row.logo_blob) fail(404, "No logo", "not_found");
    return imageResponse(c, row.logo_blob, row.logo_mime);
  });

  app.get("/api/send/:token/content", async (c) => {
    closed();
    const row = liveSend(sendTokenOf(c.req.param("token")), c);
    if (row.password_hash !== null) {
      const given = c.req.header("x-send-password") ?? "";
      if (lockedOut(row.id)) fail(429, "Too many wrong passwords. Try again in ten minutes.", "locked");
      if (given === "") fail(401, "This send needs its password", "password_required");
      if (!(await passwordOk(given, row.password_hash))) {
        wrong.set(row.id, [...(wrong.get(row.id) ?? []), Date.now()]);
        fail(403, "That password is wrong", "password");
      }
      wrong.delete(row.id);
    }
    const download = c.req.query("kind") === "download";
    const path = blobPath(row.blob);
    const stat = await fileSize(path);
    if (stat === null) fail(404, "This link has gone.", "gone");
    // counted once the bytes are known to be there
    run(download ? "UPDATE sends SET downloads = downloads + 1 WHERE id = ?" : "UPDATE sends SET opens = opens + 1 WHERE id = ?", row.id);
    const country = c.req.header("cf-ipcountry");
    run("INSERT INTO send_opens (send_id, at, kind, country) VALUES (?, ?, ?, ?)", row.id, nowIso(), download ? "download" : "open", country && /^[A-Z]{2}$/.test(country) ? country : null);
    bumpToday(download ? "send:downloaded" : "send:opened");
    // the bytes exactly as sent: the name is for the save dialog, nothing in the bytes is changed
    c.header("Content-Type", "application/octet-stream");
    c.header("Content-Length", String(stat));
    c.header("Content-Disposition", `attachment; filename="${row.name.replace(/[^\x20-\x7e]|["\\]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(row.name)}`);
    c.header("Cache-Control", "private, no-store");
    c.header("X-Content-Type-Options", "nosniff");
    c.header("X-Robots-Tag", "noindex");
    c.header("Content-Security-Policy", "default-src 'none'; sandbox");
    // whoever holds the link may read the bytes from any page (the viewer in a chat is a frame with no
    // origin of its own). No cookie is read across origins with "*", so a hidden send stays hidden there.
    c.header("Access-Control-Allow-Origin", "*");
    return c.body(fileStream(path));
  });

  app.get("/api/send/:token/opens", (c) => {
    closed();
    const row = liveSend(sendTokenOf(c.req.param("token")));
    const user = currentUser(c);
    const owner = user !== null && row.user_id === user.id;
    const key = c.req.header("x-send-key") ?? "";
    const keyed = key !== "" && safeEqual(sha256Hex(key), row.manage_hash);
    if (!owner && !keyed) fail(404, "This link has gone.", "gone");
    const counts = { opens: row.opens, downloads: row.downloads };
    // the receipts are for the owner on Rodeo Plus; anyone else sees the counts
    if (!(owner && user && planOf(user) === "supporter")) return c.json({ ...counts, receipts: null });
    const receipts = all<{ at: string; kind: string; country: string | null }>(
      "SELECT at, kind, country FROM send_opens WHERE send_id = ? ORDER BY at DESC LIMIT ?",
      row.id,
      OPENS_LISTED,
    );
    return c.json({ ...counts, receipts });
  });

  app.post("/api/send/:token/report", async (c) => {
    closed();
    const row = liveSend(sendTokenOf(c.req.param("token")));
    if (!allowed(`send:report:${clientIp(c)}`, 20, DAY)) fail(429, "Too many reports from here. Try again tomorrow.", "limit");
    // one address counts once for a send, so three reports are three people and not one person three times
    if (!allowed(`send:report:${row.id}:${clientIp(c)}`, 1, DAY)) return c.body(null, 204);
    const reports = row.reports + 1;
    const hidden = reports >= REPORTS_HIDE ? 1 : 0;
    run("UPDATE sends SET reports = ?, hidden = ? WHERE id = ?", reports, hidden, row.id);
    bumpToday("send:reported");
    // the admins hear of each report; the link is hidden at three until one of them looks
    for (const to of config.admins) {
      try {
        await sendMail(
          to,
          `A send was reported on Rodeo (${reports})`,
          `"${row.name}" (${formatBytes(row.size)}) was reported. Reports so far: ${reports}.${hidden ? " Its link is hidden now." : ""}\n\n${config.publicUrl}/send/${row.token}\n`,
        );
      } catch (err) {
        console.error("[send] could not mail a report:", err);
      }
    }
    return c.body(null, 204);
  });

  app.delete("/api/send/:token", async (c) => {
    closed();
    const token = sendTokenOf(c.req.param("token"));
    const row = get<SendRow>("SELECT * FROM sends WHERE token = ?", token);
    if (!row) fail(404, "This link has gone.", "gone");
    const user = currentUser(c);
    const key = c.req.header("x-send-key") ?? "";
    const owner = user !== null && row.user_id === user.id;
    const keyed = key !== "" && safeEqual(sha256Hex(key), row.manage_hash);
    if (!owner && !keyed) fail(403, "Only the sender can delete this send", "forbidden");
    await dropSend(row);
    return c.body(null, 204);
  });

  // a sender who closes the page or cancels drops the upload at once (it would be swept within the hour anyway)
  app.delete("/api/send/uploads/:id", async (c) => {
    closed();
    const u = ownUpload(c.req.param("id"), whoOf(c, currentUser(c)));
    if (u.busy) fail(409, "That upload is still receiving a part", "conflict");
    await dropUpload(c.req.param("id"));
    return c.body(null, 204);
  });
}

/** A file name a send keeps: its last part, control characters out, at most 200 characters. */
function cleanName(v: unknown): string {
  const raw = typeof v === "string" ? v.split(/[\\/]/).pop() ?? "" : "";
  const name = cleanLine(raw, 200);
  return name === "" ? "file" : name;
}

async function fileSize(path: string): Promise<number | null> {
  const st = await stat(path).catch(() => null);
  return st && st.isFile() ? st.size : null;
}

function imageResponse(c: Context, blob: string, mime: string | null): Response {
  if (!mime) fail(404, "No picture", "not_found");
  c.header("Content-Type", mime);
  c.header("Cache-Control", "private, max-age=300");
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Content-Security-Policy", "default-src 'none'; sandbox");
  return c.body(fileStream(blobPath(blob)));
}
