// The forum's emails (forum.ts calls these after a change is saved; a failure here never fails the
// post): a reply goes to those watching its topic, a new topic and a report go to the Rodeo team.

import { config } from "./config.ts";
import { all, get, run } from "./db.ts";
import { sendMail } from "./mail.ts";
import { inMs, MINUTE, nowIso } from "./util.ts";

/** A reply that was just posted. */
export interface ReplyNotice {
  readonly topicId: number;
  readonly title: string;
  /** the reply's address on the site, from its root ("/forum/t/12/a-title?page=2#p-340") */
  readonly path: string;
  readonly authorId: string;
  readonly authorName: string;
  /** the start of the reply, as plain words */
  readonly excerpt: string;
}

/** A topic that was just started. */
export interface TopicNotice {
  readonly topicId: number;
  readonly title: string;
  /** the category's name, as shown */
  readonly category: string;
  readonly path: string;
  readonly authorId: string;
  readonly authorName: string;
  readonly excerpt: string;
}

/** A post someone reported to the team. */
export interface ReportNotice {
  readonly title: string;
  readonly path: string;
  readonly reporterName: string;
  readonly reason: string;
  readonly excerpt: string;
}

/** A watcher who was emailed about a topic this recently is skipped, so a busy topic does not flood them. */
const WATCHER_GAP_MS = 15 * MINUTE;
/** The most watchers one reply emails. */
const MAX_RECIPIENTS = 200;
/** An unwatch token: the random string forum_watches.token holds. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{20,100}$/;

interface WatcherRow {
  user_id: string;
  token: string;
  email: string;
}

/** Emails a reply to everyone watching its topic but its author. */
export async function notifyReply(n: ReplyNotice): Promise<void> {
  try {
    const watchers = all<WatcherRow>(
      `SELECT w.user_id, w.token, u.email FROM forum_watches w JOIN users u ON u.id = w.user_id
       WHERE w.topic_id = ? AND w.user_id <> ? AND u.suspended_at IS NULL
         AND (w.mailed_at IS NULL OR w.mailed_at < ?)
       ORDER BY w.created_at LIMIT ?`,
      n.topicId,
      n.authorId,
      inMs(-WATCHER_GAP_MS),
      MAX_RECIPIENTS,
    );
    for (const w of watchers) {
      // marked before the send, so a second reply that arrives meanwhile does not email them again
      run("UPDATE forum_watches SET mailed_at = ? WHERE topic_id = ? AND user_id = ?", nowIso(), n.topicId, w.user_id);
      const text = [
        `${n.authorName} replied to "${n.title}":`,
        "",
        n.excerpt,
        "",
        `Read it: ${config.publicUrl}${n.path}`,
        "",
        `Stop emails about this topic: ${config.publicUrl}/forum/unwatch?t=${w.token}`,
      ].join("\n");
      await sendOne(w.email, `New reply: ${n.title}`, text);
    }
  } catch (err) {
    console.error("[forum] could not email the replies:", err);
  }
}

/** Tells the Rodeo team of a new topic. */
export async function notifyTopic(n: TopicNotice): Promise<void> {
  try {
    const author = authorEmail(n.authorId);
    const text = [`${n.authorName} started "${n.title}":`, "", n.excerpt, "", `${config.publicUrl}${n.path}`].join("\n");
    for (const to of config.admins) {
      if (to === author) continue;
      await sendOne(to, `New topic in ${n.category}: ${n.title}`, text);
    }
  } catch (err) {
    console.error("[forum] could not email the team about a topic:", err);
  }
}

/** Tells the Rodeo team of a reported post. */
export async function notifyReport(n: ReportNotice): Promise<void> {
  try {
    const text = [
      `${n.reporterName} reported a post in "${n.title}":`,
      "",
      `Reason: ${n.reason}`,
      "",
      n.excerpt,
      "",
      `${config.publicUrl}${n.path}`,
      "",
      `All reports: ${config.publicUrl}/forum/reports`,
    ].join("\n");
    for (const to of config.admins) await sendOne(to, `Reported post: ${n.title}`, text);
  } catch (err) {
    console.error("[forum] could not email the team about a report:", err);
  }
}

/**
 * Stops the emails an unsubscribe link stands for (forum_watches.token). Answers the topic's id, or
 * null when the link is not one (already used, or never was).
 */
export function unwatchByToken(token: string): number | null {
  if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) return null;
  const row = get<{ topic_id: number }>("SELECT topic_id FROM forum_watches WHERE token = ?", token);
  if (!row) return null;
  return run("DELETE FROM forum_watches WHERE token = ?", token) > 0 ? row.topic_id : null;
}

/** The author's address in lower case, or null when the account is gone. */
function authorEmail(userId: string): string | null {
  const row = get<{ email: string }>("SELECT email FROM users WHERE id = ?", userId);
  return row ? row.email.toLowerCase() : null;
}

/** One email; a failure is logged and the caller carries on with the rest. */
async function sendOne(to: string, subject: string, text: string): Promise<void> {
  try {
    await sendMail(to, subject, text);
  } catch (err) {
    console.error("[forum] could not send an email:", err instanceof Error ? err.message : err);
  }
}
