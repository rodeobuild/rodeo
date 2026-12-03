// The forum: topics in fixed categories (web/src/forum/rules.ts), posts written in markdown, likes,
// emails to those watching a topic, reports to the team, and the pictures and files added to posts (a
// file is everyone's to download, or sent to the Rodeo team only). This file holds
// the data and the API (/api/forum/..., listed in web/src/forum/protocol.ts); the pages themselves are
// written as HTML by forumPages.ts, and the emails are sent by forumMail.ts.
//
// An account is the editor's own (auth.ts): anyone signed in may post. The Rodeo team (ADMIN_EMAILS)
// may pin, lock, edit and delete anything, and reads the reports. Deleting is for good: a topic's
// first post takes the topic with it.

import { rm } from "node:fs/promises";
import type { Context, Hono } from "hono";
import {
  BODY_MAX,
  categoryById,
  FILE_MAX_BYTES,
  FILE_PATH,
  FILE_REFUSED,
  fileExt,
  IMAGE_MAX_BYTES,
  IMAGE_PATH,
  IMAGE_TYPES,
  POSTS_PER_PAGE,
  REPORT_MAX,
  sizeLabel,
  slugOf,
  TITLE_MAX,
  TITLE_MIN,
  topicPath,
  TOPICS_PER_PAGE,
} from "../../web/src/forum/rules.ts";
import type { Attached, Created, Deleted, ForumFile, ForumReport, ForumState, ForumUser, Liked, PostSource, Preview, Uploaded, Watching } from "../../web/src/forum/protocol.ts";
import { logAdmin } from "./adminLog.ts";
import { allowed, clientIp, currentUser, isAdmin, planOf, requireUser, type UserRow } from "./auth.ts";
import { blobPath, blobSize, commitBlob, headBytes, receiveBody } from "./blobs.ts";
import { config } from "./config.ts";
import { all, get, run, tx, type Param } from "./db.ts";
import { notifyFiles, notifyReply, notifyReport, notifyTopic, type FileNotice } from "./forumMail.ts";
import { readJson } from "./http.ts";
import { escapeHtml as esc, renderMarkdown } from "./markdown.ts";
import { receiveUpload } from "./uploads.ts";
import { cleanBody, cleanLine, DAY, fail, fileStream, GB, HOUR, inMs, MB, newId, newToken, nowIso } from "./util.ts";

/** what one account's pictures may take in all (the team's are not counted) */
const IMAGES_PER_USER = 200 * MB;
/** what one account's files may take in all (the team's are not counted) */
const FILES_PER_USER = 2 * GB;
/** a file that is in no post is deleted this long after it was sent */
const LOOSE_FILE_FOR = DAY;
/** links a post may carry from an account in its first day: what a spam account posts first */
const NEW_ACCOUNT_LINKS = 2;
const FORMER = "Former member";

// ---- rows ---------------------------------------------------------------------------------------

/** A forum_topics row with its author's and last poster's names. */
export interface TopicRow {
  id: number;
  category: string;
  title: string;
  slug: string;
  author_id: string | null;
  created_at: string;
  last_post_at: string;
  last_post_by: string | null;
  replies: number;
  pinned: number;
  locked: number;
  solved_post_id: number | null;
  author_name: string | null;
  author_avatar: string | null;
  last_name: string | null;
}

/** A forum_posts row with what is shown of its author. */
export interface PostRow {
  id: number;
  topic_id: number;
  author_id: string | null;
  seq: number;
  body: string;
  created_at: string;
  edited_at: string | null;
  likes: number;
  author_name: string | null;
  author_avatar: string | null;
  author_email: string | null;
  author_supporter_until: string | null;
}

const TOPIC_SQL = `SELECT t.*, u.name AS author_name, u.avatar_url AS author_avatar, lu.name AS last_name
  FROM forum_topics t LEFT JOIN users u ON u.id = t.author_id LEFT JOIN users lu ON lu.id = t.last_post_by`;

const POST_SQL = `SELECT p.*, u.name AS author_name, u.avatar_url AS author_avatar, u.email AS author_email,
    u.supporter_until AS author_supporter_until
  FROM forum_posts p LEFT JOIN users u ON u.id = p.author_id`;

export interface TopicQuery {
  readonly category?: string;
  readonly authorId?: string;
  /** words to find in a title or a post */
  readonly search?: string;
  /** from 1 */
  readonly page: number;
  /** pinned topics before the rest (the forum's own lists; not a search or a member's page) */
  readonly pinnedFirst?: boolean;
  readonly perPage?: number;
}

/** A page of topics, newest activity first, and how many there are in all. */
export function listTopics(q: TopicQuery): { topics: TopicRow[]; total: number } {
  const where: string[] = [];
  const params: Param[] = [];
  if (q.category !== undefined) {
    where.push("t.category = ?");
    params.push(q.category);
  }
  if (q.authorId !== undefined) {
    where.push("t.author_id = ?");
    params.push(q.authorId);
  }
  if (q.search !== undefined) {
    const like = `%${q.search.replace(/[\\%_]/g, "\\$&")}%`;
    where.push("(t.title LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM forum_posts p WHERE p.topic_id = t.id AND p.body LIKE ? ESCAPE '\\'))");
    params.push(like, like);
  }
  const cond = where.length > 0 ? ` WHERE ${where.join(" AND ")}` : "";
  const perPage = q.perPage ?? TOPICS_PER_PAGE;
  const total = get<{ n: number }>(`SELECT COUNT(*) AS n FROM forum_topics t${cond}`, ...params)?.n ?? 0;
  const order = q.pinnedFirst ? "t.pinned DESC, t.last_post_at DESC, t.id DESC" : "t.last_post_at DESC, t.id DESC";
  const topics = all<TopicRow>(`${TOPIC_SQL}${cond} ORDER BY ${order} LIMIT ? OFFSET ?`, ...params, perPage, (Math.max(1, q.page) - 1) * perPage);
  return { topics, total };
}

export function topicById(id: number): TopicRow | undefined {
  return get<TopicRow>(`${TOPIC_SQL} WHERE t.id = ?`, id);
}

/** How many topics each category holds. */
export function categoryCounts(): Map<string, number> {
  return new Map(all<{ category: string; n: number }>("SELECT category, COUNT(*) AS n FROM forum_topics GROUP BY category").map((r) => [r.category, r.n]));
}

/** A page of a topic's posts, in order. */
export function postsOf(topicId: number, page: number): PostRow[] {
  return all<PostRow>(`${POST_SQL} WHERE p.topic_id = ? ORDER BY p.seq LIMIT ? OFFSET ?`, topicId, POSTS_PER_PAGE, (Math.max(1, page) - 1) * POSTS_PER_PAGE);
}

export function postById(id: number): PostRow | undefined {
  return get<PostRow>(`${POST_SQL} WHERE p.id = ?`, id);
}

/** The page of its topic a post is on. */
export function pageOfPost(post: Pick<PostRow, "topic_id" | "seq">): number {
  const before = get<{ n: number }>("SELECT COUNT(*) AS n FROM forum_posts WHERE topic_id = ? AND seq <= ?", post.topic_id, post.seq)?.n ?? 1;
  return Math.max(1, Math.ceil(before / POSTS_PER_PAGE));
}

/** How many pages a topic's posts take. */
export function pagesOfTopic(topic: Pick<TopicRow, "replies">): number {
  return Math.max(1, Math.ceil((topic.replies + 1) / POSTS_PER_PAGE));
}

/** A post's address: its topic's page, and its anchor. */
export function postPath(topic: Pick<TopicRow, "id" | "slug">, post: Pick<PostRow, "id" | "topic_id" | "seq">): string {
  return topicPath(topic.id, topic.slug, pageOfPost(post), post.id);
}

/** A member as the forum shows them on their own page. */
export interface MemberRow {
  id: string;
  name: string;
  avatar_url: string | null;
  email: string;
  created_at: string;
  supporter_until: string | null;
  topics: number;
  posts: number;
}

export function memberById(id: string): MemberRow | undefined {
  return get<MemberRow>(
    `SELECT u.id, u.name, u.avatar_url, u.email, u.created_at, u.supporter_until,
       (SELECT COUNT(*) FROM forum_topics WHERE author_id = u.id) AS topics,
       (SELECT COUNT(*) FROM forum_posts WHERE author_id = u.id) AS posts
     FROM users u WHERE u.id = ? AND u.suspended_at IS NULL`,
    id,
  );
}

/** A member's latest replies (not the posts that opened their topics), with the topic each is in. */
export function repliesBy(userId: string, limit: number): (PostRow & { topic_title: string; topic_slug: string })[] {
  return all<PostRow & { topic_title: string; topic_slug: string }>(
    `SELECT p.*, u.name AS author_name, u.avatar_url AS author_avatar, u.email AS author_email,
       u.supporter_until AS author_supporter_until, t.title AS topic_title, t.slug AS topic_slug
     FROM forum_posts p JOIN forum_topics t ON t.id = p.topic_id LEFT JOIN users u ON u.id = p.author_id
     WHERE p.author_id = ? AND p.seq > 1 ORDER BY p.created_at DESC, p.id DESC LIMIT ?`,
    userId,
    limit,
  );
}

/** Every topic's address parts and when it last changed, for the sitemap. */
export function topicsForSitemap(): { id: number; slug: string; last_post_at: string }[] {
  return all<{ id: number; slug: string; last_post_at: string }>("SELECT id, slug, last_post_at FROM forum_topics ORDER BY last_post_at DESC LIMIT 20000");
}

/** What is shown beside a name: the Rodeo team, a supporter, or nothing. */
export function roleOf(row: { author_email: string | null; author_supporter_until: string | null }): "team" | "supporter" | null {
  if (row.author_email !== null && config.admins.has(row.author_email)) return "team";
  return planOf({ supporter_until: row.author_supporter_until }) === "supporter" ? "supporter" : null;
}

export function nameOf(name: string | null): string {
  return name ?? FORMER;
}

// ---- text ---------------------------------------------------------------------------------------

/**
 * A post's markdown as HTML. Only the forum's own pictures are loaded; any other picture is a link. A
 * link to one of the forum's files is shown as that file: its name as it was sent, its size, and whether
 * it went to the team only.
 */
export function renderPost(body: string, pagePath: string): string {
  return renderMarkdown(body, { pagePath, user: true, imageSrc: (src) => (IMAGE_PATH.test(src) ? src : ""), linkHtml: fileLinkHtml }).html;
}

// ---- files --------------------------------------------------------------------------------------

/** A forum_files row. */
export interface FileRow {
  id: string;
  user_id: string | null;
  blob: string;
  name: string;
  size: number;
  private: number;
  created_at: string;
  told_at: string | null;
  opened_at: string | null;
}

const FILE_ICON = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9.3 2H4.8c-.7 0-1.3.6-1.3 1.3v9.4c0 .7.6 1.3 1.3 1.3h6.4c.7 0 1.3-.6 1.3-1.3V5.2zM9.2 2.2v3.1h3.1" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round"/></svg>`;
const FILE_LOCK = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 7V5a3 3 0 0 1 6 0v2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><rect x="3" y="7" width="10" height="7" rx="2" fill="currentColor"/></svg>`;
const FILE_ID = /^[A-Za-z0-9_-]{22}$/;

function fileById(id: string): FileRow | undefined {
  return get<FileRow>("SELECT * FROM forum_files WHERE id = ?", id);
}

/** `name` cut to `max` characters with its extension kept. */
function shortName(name: string, max: number): string {
  const chars = Array.from(name);
  if (chars.length <= max) return name;
  const ext = fileExt(name);
  const tail = ext && ext.length <= 12 ? `.${ext}` : "";
  return `${chars.slice(0, max - tail.length).join("")}${tail}`;
}

/** A file's name as its sender's computer gave it (X-File-Name, percent-encoded), without folders or control characters. */
function fileNameOf(raw: string | undefined): string {
  let name = "";
  try {
    name = decodeURIComponent(raw ?? "");
  } catch {
    name = "";
  }
  name = name
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/^.*[\\/]/, "")
    // a dot or a space at the end is dropped by Windows, which would turn "setup.exe." back into a program
    .replace(/[. ]+$/, "")
    .trim();
  return shortName(name, 120) || "file";
}

/** A file's address. The name after its id is for whoever reads the link; the id alone finds it. */
export function fileUrl(file: Pick<FileRow, "id" | "name">): string {
  const plain = file.name
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[-.]+|-+$/g, "");
  return `/forum/file/${file.id}/${shortName(plain, 80) || "file"}`;
}

/** A link to one of the forum's files as a post shows it; null for any other link. */
function fileLinkHtml(href: string, inner: string): string | null {
  const m = FILE_PATH.exec(href);
  if (!m) return null;
  const file = fileById(m[1] ?? "");
  if (!file) return `<span class="f-file is-gone">${FILE_ICON}<span class="f-file-name">${inner}</span><span class="f-file-meta">Removed</span></span>`;
  const secret = file.private === 1;
  return (
    `<a class="f-file${secret ? " is-private" : ""}" href="${esc(fileUrl(file))}" rel="nofollow">${secret ? FILE_LOCK : FILE_ICON}` +
    `<span class="f-file-name">${esc(file.name)}</span><span class="f-file-meta">${esc(sizeLabel(file.size))}${secret ? " · Rodeo team only" : ""}</span></a>`
  );
}

/** The ids of the forum's files a post's words link to. */
function fileIdsIn(body: string): string[] {
  const ids = new Set<string>();
  for (const m of body.matchAll(/\/forum\/file\/([A-Za-z0-9_-]{22})\//g)) if (m[1] && ids.size < 40) ids.add(m[1]);
  return [...ids];
}

/**
 * Records which files a post holds, from the links in its words (call inside the post's transaction).
 * A file sent to the team only counts in its sender's posts alone: a link to it in someone else's
 * neither keeps it nor opens it.
 */
function linkFiles(postId: number, body: string, authorId: string | null): void {
  run("DELETE FROM forum_post_files WHERE post_id = ?", postId);
  for (const id of fileIdsIn(body)) {
    const file = fileById(id);
    if (!file || (file.private === 1 && file.user_id !== authorId)) continue;
    run("INSERT OR IGNORE INTO forum_post_files (post_id, file_id) VALUES (?, ?)", postId, id);
  }
}

/** The files in a post that went to the team only and that the team has not been emailed of; marks them told. */
function untoldFiles(postId: number): FileNotice[] {
  const rows = all<FileRow>(
    "SELECT f.* FROM forum_files f JOIN forum_post_files l ON l.file_id = f.id WHERE l.post_id = ? AND f.private = 1 AND f.told_at IS NULL",
    postId,
  );
  const now = nowIso();
  for (const f of rows) run("UPDATE forum_files SET told_at = ? WHERE id = ?", now, f.id);
  return rows.map((f) => ({ name: f.name, size: sizeLabel(f.size), path: fileUrl(f) }));
}

/** Whether a request may have a file, and the file if so. */
export type FileAnswer = { readonly file: FileRow } | { readonly refused: 403 | 404 | 429 };

/**
 * The file a download asks for. A file in a post is anyone's, unless it went to the team only: then it
 * is its sender's and the team's. A file in no post yet (its post is still being written) is its sender's.
 */
export function fileFor(c: Context, id: string): FileAnswer {
  const file = FILE_ID.test(id) ? fileById(id) : undefined;
  if (!file) return { refused: 404 };
  const user = currentUser(c);
  const own = user !== null && file.user_id === user.id;
  const posted = get("SELECT 1 AS x FROM forum_post_files WHERE file_id = ? LIMIT 1", file.id) !== undefined;
  const team = user !== null && isAdmin(user);
  if (!own) {
    if (!posted) return { refused: 404 };
    if (file.private === 1 && !team) return { refused: 403 };
    if (!team && !allowed(`forum:download:${clientIp(c)}`, 120, HOUR)) return { refused: 429 };
  }
  if (team && !own && file.opened_at === null) run("UPDATE forum_files SET opened_at = ? WHERE id = ?", nowIso(), file.id);
  return { file };
}

/**
 * A file's bytes, as a download and nothing else: never shown in the page, never read as a page or a
 * script whatever it holds, and never kept by a cache (who may have it can change).
 */
export async function fileResponse(c: Context, file: FileRow): Promise<Response | null> {
  const size = await blobSize(file.blob);
  if (size === null) return null;
  c.header("Content-Type", "application/octet-stream");
  c.header("Content-Length", String(size));
  c.header("Content-Disposition", `attachment; filename="${file.name.replace(/[^\x20-\x7e]|["\\]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(file.name)}`);
  c.header("Cache-Control", "private, no-store");
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Robots-Tag", "noindex");
  c.header("Content-Security-Policy", "default-src 'none'; sandbox");
  return c.body(fileStream(blobPath(file.blob)));
}

/** Deletes the files that are in no post a day after they were sent: a post never sent, a link taken out, a post deleted (housekeeping). */
export async function sweepForumFiles(): Promise<number> {
  const loose = all<{ id: string; blob: string }>(
    "SELECT id, blob FROM forum_files WHERE created_at <= ? AND id NOT IN (SELECT file_id FROM forum_post_files)",
    inMs(-LOOSE_FILE_FOR),
  );
  for (const f of loose) {
    run("DELETE FROM forum_files WHERE id = ?", f.id);
    await rm(blobPath(f.blob), { force: true });
  }
  return loose.length;
}

/** The start of a post as plain words, for a list, a description or an email. */
export function excerptOf(body: string, max = 200): string {
  const first = renderMarkdown(body, { pagePath: "/forum", user: true, imageSrc: () => "" }).firstParagraph;
  const text = (first || body.replace(/```[\s\S]*?```/g, " ").replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[#>*_`~|-]+/g, " "))
    .replace(/\s+/g, " ")
    .trim();
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  const cut = chars.slice(0, max).join("");
  const space = cut.lastIndexOf(" ");
  return `${cut.slice(0, space > max * 0.6 ? space : max).replace(/[\s,;:.–-]+$/, "")}…`;
}

function titleOf(v: unknown): string {
  const title = cleanLine(v, TITLE_MAX + 1);
  const length = Array.from(title).length;
  if (length < TITLE_MIN) fail(400, "Give the topic a title");
  if (length > TITLE_MAX) fail(400, `Keep the title under ${TITLE_MAX} characters`);
  return title;
}

function bodyOf(v: unknown, user: UserRow): string {
  const body = cleanBody(v, BODY_MAX + 1);
  if (!body) fail(400, "Write something first");
  if (Array.from(body).length > BODY_MAX) fail(400, `That is longer than a post can be (${BODY_MAX.toLocaleString("en")} characters)`);
  const links = body.match(/https?:\/\//gi)?.length ?? 0;
  if (links > NEW_ACCOUNT_LINKS && !isAdmin(user) && Date.now() - Date.parse(user.created_at) < DAY) {
    fail(400, `A new account can add ${NEW_ACCOUNT_LINKS} links to a post on its first day`, "too_many_links");
  }
  return body;
}

// ---- requests -----------------------------------------------------------------------------------

function idParam(c: Context, name = "id"): number {
  const raw = c.req.param(name) ?? "";
  const id = /^[1-9][0-9]{0,14}$/.test(raw) ? Number(raw) : NaN;
  if (!Number.isSafeInteger(id)) fail(404, "Not found", "not_found");
  return id;
}

function requireTopic(id: number): TopicRow {
  const topic = topicById(id);
  if (!topic) fail(404, "That topic is no longer here", "not_found");
  return topic;
}

function requirePost(id: number): PostRow {
  const post = postById(id);
  if (!post) fail(404, "That post is no longer here", "not_found");
  return post;
}

/** Counts a member's action against an hourly limit; the team is not limited. */
function limit(user: UserRow, what: string, max: number): void {
  if (isAdmin(user)) return;
  if (!allowed(`forum:${what}:${user.id}`, max, HOUR)) fail(429, "That's a lot in a short time. Try again in a few minutes.", "rate_limited");
}

function forumUser(user: UserRow): ForumUser {
  return { id: user.id, name: user.name, avatarUrl: user.avatar_url, admin: isAdmin(user) };
}

function watch(topicId: number, userId: string, now: string): void {
  run("INSERT OR IGNORE INTO forum_watches (topic_id, user_id, token, created_at) VALUES (?, ?, ?, ?)", topicId, userId, newToken(), now);
}

/** Sets a topic's reply count and last post from its posts, after one was removed. */
function recount(topicId: number): void {
  run(
    `UPDATE forum_topics SET
       replies = (SELECT COUNT(*) - 1 FROM forum_posts WHERE topic_id = forum_topics.id),
       last_post_at = (SELECT created_at FROM forum_posts WHERE topic_id = forum_topics.id ORDER BY seq DESC LIMIT 1),
       last_post_by = (SELECT author_id FROM forum_posts WHERE topic_id = forum_topics.id ORDER BY seq DESC LIMIT 1),
       solved_post_id = (SELECT id FROM forum_posts WHERE id = forum_topics.solved_post_id)
     WHERE id = ?`,
    topicId,
  );
}

/** Applies a new title or category to a topic, for its author or the team. Returns the slug it now has. */
function retitle(topic: TopicRow, user: UserRow, body: Record<string, unknown>): string {
  let { title, slug, category } = topic;
  if (body.title !== undefined) {
    title = titleOf(body.title);
    slug = slugOf(title);
  }
  if (body.category !== undefined && body.category !== topic.category) {
    const to = categoryById(typeof body.category === "string" ? body.category : "");
    if (!to) fail(400, "Choose a category");
    if (to.staffOnly && !isAdmin(user)) fail(403, `Only the Rodeo team posts topics in ${to.name}`, "forbidden");
    category = to.id;
  }
  if (title !== topic.title || category !== topic.category) {
    run("UPDATE forum_topics SET title = ?, slug = ?, category = ? WHERE id = ?", title, slug, category, topic.id);
  }
  return slug;
}

/** Logs what an admin did to someone else's topic or post. */
function logTeam(user: UserRow, authorId: string | null, action: string, target: string, detail: string | null = null): void {
  if (isAdmin(user) && authorId !== user.id) logAdmin(user, action, target, detail);
}

/** A notice that fails must not fail the post it tells of. */
function quietly(sending: Promise<void>): void {
  sending.catch((e: unknown) => console.error("[forum] a notice was not sent:", e instanceof Error ? e.message : e));
}

/** The picture type a file's first bytes show, or null. */
function sniffImage(head: Buffer): { mime: string; ext: string } | null {
  if (head.length >= 8 && head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: "image/png", ext: "png" };
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return { mime: "image/jpeg", ext: "jpg" };
  if (head.length >= 6 && (head.subarray(0, 6).toString("latin1") === "GIF87a" || head.subarray(0, 6).toString("latin1") === "GIF89a")) return { mime: "image/gif", ext: "gif" };
  if (head.length >= 12 && head.subarray(0, 4).toString("latin1") === "RIFF" && head.subarray(8, 12).toString("latin1") === "WEBP") return { mime: "image/webp", ext: "webp" };
  return null;
}

const IMAGE_EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };

export function registerForum(app: Hono): void {
  app.get("/api/forum/state", (c) => {
    const user = currentUser(c);
    const raw = c.req.query("topic") ?? "";
    const topicId = /^[1-9][0-9]{0,14}$/.test(raw) ? Number(raw) : null;
    const state: ForumState = {
      user: user ? forumUser(user) : null,
      auth: { email: config.emailAuth, oauth: (["google", "microsoft", "github"] as const).filter((p) => config.oauth[p]) },
      liked:
        user && topicId !== null
          ? all<{ post_id: number }>(
              "SELECT l.post_id FROM forum_likes l JOIN forum_posts p ON p.id = l.post_id WHERE l.user_id = ? AND p.topic_id = ?",
              user.id,
              topicId,
            ).map((r) => r.post_id)
          : [],
      watching: user && topicId !== null ? get("SELECT 1 AS x FROM forum_watches WHERE topic_id = ? AND user_id = ?", topicId, user.id) !== undefined : false,
      openReports: user && isAdmin(user) ? (get<{ n: number }>("SELECT COUNT(*) AS n FROM forum_reports WHERE resolved_at IS NULL")?.n ?? 0) : 0,
      newFiles:
        user && isAdmin(user)
          ? (get<{ n: number }>(
              "SELECT COUNT(*) AS n FROM forum_files WHERE private = 1 AND opened_at IS NULL AND user_id IS NOT ? AND id IN (SELECT file_id FROM forum_post_files)",
              user.id,
            )?.n ?? 0)
          : 0,
    };
    return c.json(state);
  });

  app.post("/api/forum/topics", async (c) => {
    const user = requireUser(c);
    const body = await readJson(c, MB);
    const category = categoryById(typeof body.category === "string" ? body.category : "");
    if (!category) fail(400, "Choose a category");
    if (category.staffOnly && !isAdmin(user)) fail(403, `Only the Rodeo team posts topics in ${category.name}`, "forbidden");
    const title = titleOf(body.title);
    const text = bodyOf(body.body, user);
    limit(user, "topic", 5);
    const now = nowIso();
    const slug = slugOf(title);
    const made = tx(() => {
      const topic = get<{ id: number }>(
        "INSERT INTO forum_topics (category, title, slug, author_id, created_at, last_post_at, last_post_by) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id",
        category.id,
        title,
        slug,
        user.id,
        now,
        now,
        user.id,
      );
      if (!topic) fail(500, "The topic could not be saved");
      const post = get<{ id: number }>("INSERT INTO forum_posts (topic_id, author_id, seq, body, created_at) VALUES (?, ?, 1, ?, ?) RETURNING id", topic.id, user.id, text, now);
      if (!post) fail(500, "The topic could not be saved");
      watch(topic.id, user.id, now);
      linkFiles(post.id, text, user.id);
      return { topicId: topic.id, postId: post.id, files: untoldFiles(post.id) };
    });
    const path = topicPath(made.topicId, slug);
    quietly(notifyTopic({ topicId: made.topicId, title, category: category.name, path, authorId: user.id, authorName: user.name, excerpt: excerptOf(text, 600), files: made.files }));
    return c.json<Created>({ topicId: made.topicId, postId: made.postId, path }, 201);
  });

  // The title and category are the author's (and the team's); pinning and locking are the team's; the
  // answer is chosen by the author or the team.
  app.patch("/api/forum/topics/:id", async (c) => {
    const user = requireUser(c);
    const topic = requireTopic(idParam(c));
    const body = await readJson(c);
    const admin = isAdmin(user);
    const own = topic.author_id === user.id;
    let slug = topic.slug;
    if (body.title !== undefined || body.category !== undefined) {
      if (!own && !admin) fail(403, "Only its author can change a topic", "forbidden");
      slug = retitle(topic, user, body);
      logTeam(user, topic.author_id, "forum:retitle", String(topic.id), topic.title);
    }
    for (const flag of ["pinned", "locked"] as const) {
      const value = body[flag];
      if (value === undefined) continue;
      if (!admin) fail(403, "Only the Rodeo team can do that", "forbidden");
      if (typeof value !== "boolean") fail(400, `${flag} must be true or false`);
      run(`UPDATE forum_topics SET ${flag} = ? WHERE id = ?`, value ? 1 : 0, topic.id);
      logAdmin(user, `forum:${value ? "" : "un"}${flag === "pinned" ? "pin" : "lock"}`, String(topic.id), topic.title);
    }
    if (body.solvedPostId !== undefined) {
      if (!own && !admin) fail(403, "Only the topic's author can choose the answer", "forbidden");
      if (body.solvedPostId === null) {
        run("UPDATE forum_topics SET solved_post_id = NULL WHERE id = ?", topic.id);
      } else {
        const answer = typeof body.solvedPostId === "number" ? postById(body.solvedPostId) : undefined;
        if (!answer || answer.topic_id !== topic.id || answer.seq === 1) fail(400, "The answer must be one of the topic's replies");
        run("UPDATE forum_topics SET solved_post_id = ? WHERE id = ?", answer.id, topic.id);
      }
    }
    const first = get<{ id: number }>("SELECT id FROM forum_posts WHERE topic_id = ? AND seq = 1", topic.id);
    return c.json<Created>({ topicId: topic.id, postId: first?.id ?? 0, path: topicPath(topic.id, slug) });
  });

  app.post("/api/forum/topics/:id/posts", async (c) => {
    const user = requireUser(c);
    const topic = requireTopic(idParam(c));
    if (topic.locked === 1 && !isAdmin(user)) fail(403, "This topic is locked", "locked");
    const text = bodyOf((await readJson(c, MB)).body, user);
    limit(user, "post", 30);
    const now = nowIso();
    const post = tx(() => {
      const row = get<{ id: number; seq: number }>(
        `INSERT INTO forum_posts (topic_id, author_id, seq, body, created_at)
         VALUES (?, ?, (SELECT COALESCE(MAX(seq), 0) + 1 FROM forum_posts WHERE topic_id = ?), ?, ?) RETURNING id, seq`,
        topic.id,
        user.id,
        topic.id,
        text,
        now,
      );
      if (!row) fail(500, "The reply could not be saved");
      run("UPDATE forum_topics SET replies = replies + 1, last_post_at = ?, last_post_by = ? WHERE id = ?", now, user.id, topic.id);
      watch(topic.id, user.id, now);
      linkFiles(row.id, text, user.id);
      return { ...row, files: untoldFiles(row.id) };
    });
    const path = postPath(topic, { id: post.id, topic_id: topic.id, seq: post.seq });
    quietly(notifyReply({ topicId: topic.id, title: topic.title, path, authorId: user.id, authorName: user.name, excerpt: excerptOf(text, 600) }));
    if (post.files.length > 0) quietly(notifyFiles({ title: topic.title, path, authorId: user.id, authorName: user.name, files: post.files }));
    return c.json<Created>({ topicId: topic.id, postId: post.id, path }, 201);
  });

  app.put("/api/forum/topics/:id/watch", (c) => {
    const user = requireUser(c);
    const topic = requireTopic(idParam(c));
    watch(topic.id, user.id, nowIso());
    return c.json<Watching>({ watching: true });
  });

  app.delete("/api/forum/topics/:id/watch", (c) => {
    const user = requireUser(c);
    run("DELETE FROM forum_watches WHERE topic_id = ? AND user_id = ?", idParam(c), user.id);
    return c.json<Watching>({ watching: false });
  });

  // The markdown as written, for editing and quoting. Posts are public, so this is too.
  app.get("/api/forum/posts/:id/source", (c) => {
    const post = requirePost(idParam(c));
    if (post.seq !== 1) return c.json<PostSource>({ body: post.body });
    const topic = requireTopic(post.topic_id);
    return c.json<PostSource>({ body: post.body, title: topic.title, category: topic.category });
  });

  // A post's words are its author's (and the team's). A topic's first post carries the topic's title
  // and category, changed with it.
  app.patch("/api/forum/posts/:id", async (c) => {
    const user = requireUser(c);
    const post = requirePost(idParam(c));
    const topic = requireTopic(post.topic_id);
    const admin = isAdmin(user);
    if (post.author_id !== user.id && !admin) fail(403, "Only its author can edit a post", "forbidden");
    if (topic.locked === 1 && !admin) fail(403, "This topic is locked", "locked");
    const body = await readJson(c, MB);
    const text = bodyOf(body.body, user);
    limit(user, "edit", 60);
    const saved = tx(() => {
      if (text !== post.body) run("UPDATE forum_posts SET body = ?, edited_at = ? WHERE id = ?", text, nowIso(), post.id);
      // the files are the post's author's, whoever edits it
      linkFiles(post.id, text, post.author_id);
      return { slug: post.seq === 1 ? retitle(topic, user, body) : topic.slug, files: untoldFiles(post.id) };
    });
    logTeam(user, post.author_id, "forum:edit", `${topic.id}#${post.id}`, topic.title);
    const path = postPath({ id: topic.id, slug: saved.slug }, post);
    if (saved.files.length > 0 && post.author_id !== null) {
      quietly(notifyFiles({ title: topic.title, path, authorId: post.author_id, authorName: nameOf(post.author_name), files: saved.files }));
    }
    return c.json<Created>({ topicId: topic.id, postId: post.id, path });
  });

  // A reply goes for good. A topic's first post takes the topic with it: its author may do that
  // only while nobody has replied, the team at any time.
  app.delete("/api/forum/posts/:id", (c) => {
    const user = requireUser(c);
    const post = requirePost(idParam(c));
    const topic = requireTopic(post.topic_id);
    const admin = isAdmin(user);
    if (post.author_id !== user.id && !admin) fail(403, "Only its author can delete a post", "forbidden");
    if (post.seq === 1) {
      if (topic.replies > 0 && !admin) fail(403, "A topic with replies stays. Ask the Rodeo team if it has to go.", "forbidden");
      run("DELETE FROM forum_topics WHERE id = ?", topic.id);
      logTeam(user, post.author_id, "forum:delete-topic", String(topic.id), topic.title);
      return c.json<Deleted>({ path: "/forum", topicDeleted: true });
    }
    tx(() => {
      run("DELETE FROM forum_posts WHERE id = ?", post.id);
      recount(topic.id);
    });
    logTeam(user, post.author_id, "forum:delete-post", `${topic.id}#${post.id}`, excerptOf(post.body, 120));
    return c.json<Deleted>({ path: topicPath(topic.id, topic.slug), topicDeleted: false });
  });

  const like = (c: Context, on: boolean): Response => {
    const user = requireUser(c);
    const post = requirePost(idParam(c));
    if (on && post.author_id === user.id) fail(400, "That's your own post");
    limit(user, "like", 300);
    const likes = tx(() => {
      if (on) run("INSERT OR IGNORE INTO forum_likes (post_id, user_id, created_at) VALUES (?, ?, ?)", post.id, user.id, nowIso());
      else run("DELETE FROM forum_likes WHERE post_id = ? AND user_id = ?", post.id, user.id);
      run("UPDATE forum_posts SET likes = (SELECT COUNT(*) FROM forum_likes WHERE post_id = forum_posts.id) WHERE id = ?", post.id);
      return get<{ likes: number }>("SELECT likes FROM forum_posts WHERE id = ?", post.id)?.likes ?? 0;
    });
    return c.json<Liked>({ likes, liked: on });
  };
  app.put("/api/forum/posts/:id/like", (c) => like(c, true));
  app.delete("/api/forum/posts/:id/like", (c) => like(c, false));

  app.post("/api/forum/posts/:id/report", async (c) => {
    const user = requireUser(c);
    const post = requirePost(idParam(c));
    const topic = requireTopic(post.topic_id);
    const reason = cleanBody((await readJson(c)).reason, REPORT_MAX);
    if (reason.length < 3) fail(400, "Say what is wrong with it");
    limit(user, "report", 10);
    // one open report a person a post: a second says the same thing
    const added = run("INSERT OR IGNORE INTO forum_reports (post_id, reporter_id, reason, created_at) VALUES (?, ?, ?, ?)", post.id, user.id, reason, nowIso());
    if (added === 1) {
      quietly(notifyReport({ title: topic.title, path: postPath(topic, post), reporterName: user.name, reason, excerpt: excerptOf(post.body, 600) }));
    }
    return c.json({ ok: true }, 201);
  });

  app.post("/api/forum/preview", async (c) => {
    const user = requireUser(c);
    limit(user, "preview", 240);
    const body = cleanBody((await readJson(c, MB)).body, BODY_MAX);
    return c.json<Preview>({ html: renderPost(body, "/forum") });
  });

  // A picture for a post: the bytes as the request's body. What it is comes from its first bytes,
  // not from what the request says, and only the four web picture types are kept.
  app.post("/api/forum/images", async (c) => {
    const user = requireUser(c);
    const declared = (c.req.header("content-type") ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
    if (!IMAGE_TYPES.includes(declared)) fail(415, "Pictures can be PNG, JPEG, WebP or GIF", "invalid");
    limit(user, "image", 30);
    if (!isAdmin(user)) {
      const used = get<{ n: number }>("SELECT COALESCE(SUM(size), 0) AS n FROM forum_images WHERE user_id = ?", user.id)?.n ?? 0;
      if (used >= IMAGES_PER_USER) fail(413, "Your pictures on the forum have reached their limit", "too_large");
    }
    const received = await receiveBody(c.req.raw, IMAGE_MAX_BYTES, "The picture");
    const kind = sniffImage(await headBytes(received.tmp, 12));
    if (!kind) {
      await rm(received.tmp, { force: true });
      fail(415, "Pictures can be PNG, JPEG, WebP or GIF", "invalid");
    }
    const blob = await commitBlob(received);
    const id = newId();
    try {
      run("INSERT INTO forum_images (id, user_id, blob, mime, size, created_at) VALUES (?, ?, ?, ?, ?, ?)", id, user.id, blob, kind.mime, received.size, nowIso());
    } catch (e) {
      await rm(blobPath(blob), { force: true });
      throw e;
    }
    return c.json<Uploaded>({ url: `/forum/img/${id}.${kind.ext}` }, 201);
  });

  // A post's picture. Its address never changes what it holds, so it is kept for good by caches; it
  // is sent as a picture and nothing else (no sniffing, no scripts), whatever its bytes are.
  app.get("/forum/img/:name", async (c) => {
    const m = /^([A-Za-z0-9_-]{22})\.(png|jpg|webp|gif)$/.exec(c.req.param("name"));
    const row = m ? get<{ blob: string; mime: string }>("SELECT blob, mime FROM forum_images WHERE id = ?", m[1]) : undefined;
    const size = row && m && IMAGE_EXT[row.mime] === m[2] ? await blobSize(row.blob) : null;
    if (!row || size === null) {
      c.header("Cache-Control", "no-store");
      return c.text("Not found", 404);
    }
    c.header("Content-Type", row.mime);
    c.header("Content-Length", String(size));
    c.header("Cache-Control", "public, max-age=31536000, immutable");
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Content-Security-Policy", "default-src 'none'; sandbox");
    return c.body(fileStream(blobPath(row.blob)));
  });

  // A file for a post: its bytes as the request's body, or sent in parts first (uploads.ts) and named
  // by X-Upload-Id, with its name in X-File-Name. ?private=1 sends it to the Rodeo team only. It is
  // given to nobody else until a post links to it (GET /forum/file/..., forumPages.ts).
  app.post("/api/forum/files", async (c) => {
    const user = requireUser(c);
    const name = fileNameOf(c.req.header("x-file-name"));
    if (FILE_REFUSED.includes(fileExt(name))) fail(415, "Programs and installers can't be attached", "invalid");
    const secret = c.req.query("private") === "1";
    limit(user, "file", 20);
    const used = isAdmin(user) ? 0 : (get<{ n: number }>("SELECT COALESCE(SUM(size), 0) AS n FROM forum_files WHERE user_id = ?", user.id)?.n ?? 0);
    if (used >= FILES_PER_USER) fail(413, "Your files on the forum have reached their limit", "too_large");
    const stored = get<{ n: number }>("SELECT COALESCE(SUM(size), 0) AS n FROM forum_files")?.n ?? 0;
    if (stored >= config.forumFilesMax) fail(413, "The forum can't take more files just now", "too_large");
    const received = await receiveUpload(c.req.raw, user.id, FILE_MAX_BYTES, "The file");
    if (used + received.size > FILES_PER_USER) {
      await rm(received.tmp, { force: true });
      fail(413, "Your files on the forum have reached their limit", "too_large");
    }
    const blob = await commitBlob(received);
    const file = { id: newId(), name };
    try {
      run("INSERT INTO forum_files (id, user_id, blob, name, size, private, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)", file.id, user.id, blob, name, received.size, secret ? 1 : 0, nowIso());
    } catch (e) {
      await rm(blobPath(blob), { force: true });
      throw e;
    }
    const url = fileUrl(file);
    return c.json<Attached>({ url, markdown: `[${name.replace(/[[\]\\`*_~<>]/g, " ").replace(/\s+/g, " ").trim() || "file"}](${url})`, private: secret }, 201);
  });

  // The files in posts, newest first, for the team: what was sent to them alone, and what is public.
  app.get("/api/forum/files", (c) => {
    const user = requireUser(c);
    if (!isAdmin(user)) fail(403, "Only the Rodeo team can see this", "forbidden");
    const rows = all<FileRow & { sender: string | null; post_id: number; seq: number; topic_id: number; title: string; slug: string }>(
      `SELECT f.*, u.name AS sender, p.id AS post_id, p.seq, p.topic_id, t.title, t.slug
       FROM forum_files f
         JOIN forum_posts p ON p.id = (SELECT MIN(post_id) FROM forum_post_files WHERE file_id = f.id)
         JOIN forum_topics t ON t.id = p.topic_id
         LEFT JOIN users u ON u.id = f.user_id
       ORDER BY f.created_at DESC LIMIT 300`,
    );
    const files: ForumFile[] = rows.map((f) => ({
      id: f.id,
      name: f.name,
      size: f.size,
      url: fileUrl(f),
      private: f.private === 1,
      opened: f.opened_at !== null,
      sender: nameOf(f.sender),
      senderId: f.user_id,
      topicTitle: f.title,
      path: postPath({ id: f.topic_id, slug: f.slug }, { id: f.post_id, topic_id: f.topic_id, seq: f.seq }),
      createdAt: f.created_at,
    }));
    return c.json({ files });
  });

  // A file goes for good: its sender's to take back, or the team's to remove. The post that linked to
  // it shows it as removed.
  app.delete("/api/forum/files/:id", async (c) => {
    const user = requireUser(c);
    const id = c.req.param("id");
    const file = FILE_ID.test(id) ? fileById(id) : undefined;
    if (!file || (file.user_id !== user.id && !isAdmin(user))) fail(404, "That file is no longer here", "not_found");
    run("DELETE FROM forum_files WHERE id = ?", file.id);
    await rm(blobPath(file.blob), { force: true });
    logTeam(user, file.user_id, "forum:delete-file", file.id, file.name);
    return c.json({ ok: true });
  });

  // Every topic and reply of one member, gone: what a spam account leaves behind. The account itself
  // is suspended from the admin page.
  app.delete("/api/forum/members/:id/posts", (c) => {
    const user = requireUser(c);
    if (!isAdmin(user)) fail(403, "Only the Rodeo team can do that", "forbidden");
    const id = c.req.param("id");
    const removed = tx(() => {
      const touched = all<{ topic_id: number }>(
        "SELECT DISTINCT p.topic_id FROM forum_posts p JOIN forum_topics t ON t.id = p.topic_id WHERE p.author_id = ? AND t.author_id IS NOT ?",
        id,
        id,
      );
      const topics = run("DELETE FROM forum_topics WHERE author_id = ?", id);
      const replies = run("DELETE FROM forum_posts WHERE author_id = ?", id);
      for (const t of touched) recount(t.topic_id);
      return { topics, replies };
    });
    logAdmin(user, "forum:remove-posts", id, `${removed.topics} topics, ${removed.replies} replies`);
    return c.json(removed);
  });

  app.get("/api/forum/reports", (c) => {
    const user = requireUser(c);
    if (!isAdmin(user)) fail(403, "Only the Rodeo team can see this", "forbidden");
    const rows = all<{
      id: number;
      post_id: number;
      reason: string;
      created_at: string;
      reporter: string | null;
      author: string | null;
      body: string;
      seq: number;
      topic_id: number;
      title: string;
      slug: string;
    }>(
      `SELECT r.id, r.post_id, r.reason, r.created_at, ru.name AS reporter, au.name AS author, p.body, p.seq, p.topic_id, t.title, t.slug
       FROM forum_reports r JOIN forum_posts p ON p.id = r.post_id JOIN forum_topics t ON t.id = p.topic_id
         LEFT JOIN users ru ON ru.id = r.reporter_id LEFT JOIN users au ON au.id = p.author_id
       WHERE r.resolved_at IS NULL ORDER BY r.created_at DESC LIMIT 200`,
    );
    const reports: ForumReport[] = rows.map((r) => ({
      id: r.id,
      postId: r.post_id,
      topicTitle: r.title,
      path: postPath({ id: r.topic_id, slug: r.slug }, { id: r.post_id, topic_id: r.topic_id, seq: r.seq }),
      author: nameOf(r.author),
      reporter: nameOf(r.reporter),
      reason: r.reason,
      excerpt: excerptOf(r.body, 300),
      createdAt: r.created_at,
    }));
    return c.json({ reports });
  });

  app.post("/api/forum/reports/:id/resolve", (c) => {
    const user = requireUser(c);
    if (!isAdmin(user)) fail(403, "Only the Rodeo team can do that", "forbidden");
    const id = idParam(c);
    run("UPDATE forum_reports SET resolved_at = ? WHERE id = ? AND resolved_at IS NULL", nowIso(), id);
    logAdmin(user, "forum:resolve-report", String(id));
    return c.json({ ok: true });
  });
}
