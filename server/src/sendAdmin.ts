// The admin page's Sends tab: the files people sent with Send a file (send.ts), newest first, with
// their counts, and what an admin does with each. Hiding a send takes its link down; un-hiding puts
// it back and sets its reports to 0; deleting removes the row and its files. None of these routes
// sends file bytes: a moderator opens the send's public link to look at it. Every change is written
// to the admin log.
//
//   GET    /api/admin/sends?filter=all|reported|hidden&limit=&offset=   the list and its totals
//   POST   /api/admin/sends/:token/hide                                  take the link down
//   POST   /api/admin/sends/:token/unhide                                put it back, reports at 0
//   DELETE /api/admin/sends/:token                                       delete it and its files

import type { Context, Hono } from "hono";
import type { AdminSendFilter, AdminSendRow, AdminSends } from "../../web/src/platform/protocol.ts";
import { SEND_TOKEN } from "../../web/src/send/rules.ts";
import { logAdmin } from "./adminLog.ts";
import { isAdmin, requireUser, type UserRow } from "./auth.ts";
import { config } from "./config.ts";
import { all, get, run } from "./db.ts";
import { dropSend, type SendRow } from "./send.ts";
import { fail, formatBytes } from "./util.ts";

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

/** The WHERE clause each filter reads. A reported send counts in "reported" even when it is hidden too. */
const WHERE: Record<AdminSendFilter, string> = {
  all: "",
  reported: "WHERE s.reports > 0",
  hidden: "WHERE s.hidden = 1",
};

/** A send with its account's email (null for a guest's send). */
interface ListedSend extends SendRow {
  email: string | null;
}

/** Only admins may look at or change sends; a signed-out visitor gets 401, a signed-in non-admin 403. */
function requireAdmin(c: Context): UserRow {
  const user = requireUser(c);
  if (!isAdmin(user)) fail(403, "Only admins can do this", "forbidden");
  return user;
}

/** The send a path names, or a 404 when there is no such send. */
function sendParam(c: Context): SendRow {
  const token = c.req.param("token") ?? "";
  const row = SEND_TOKEN.test(token) ? get<SendRow>("SELECT * FROM sends WHERE token = ?", token) : undefined;
  if (!row) fail(404, "This send has gone.", "gone");
  return row;
}

/** What the Sends tab shows of a send: its facts and counts, never its file's id, its manage key or its password. */
function rowOf(s: ListedSend): AdminSendRow {
  return {
    token: s.token,
    name: s.name,
    size: s.size,
    kind: s.kind,
    createdAt: s.created_at,
    expiresAt: s.expires_at,
    from: s.user_id ? "account" : "guest",
    email: s.user_id ? s.email : null,
    opens: s.opens,
    downloads: s.downloads,
    reports: s.reports,
    hidden: s.hidden === 1,
    password: s.password_hash !== null,
  };
}

/** A whole number from a query string, kept between `min` and `max`; `fallback` when it is not a number. */
function intParam(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = Math.floor(Number(raw ?? fallback));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

export function registerSendAdmin(app: Hono): void {
  app.get("/api/admin/sends", (c) => {
    requireAdmin(c);
    const raw = c.req.query("filter") ?? "all";
    if (raw !== "all" && raw !== "reported" && raw !== "hidden") fail(400, "Filter must be all, reported or hidden", "bad_filter");
    const filter: AdminSendFilter = raw;
    const limit = intParam(c.req.query("limit"), DEFAULT_LIMIT, 1, MAX_LIMIT);
    const offset = intParam(c.req.query("offset"), 0, 0, Number.MAX_SAFE_INTEGER);

    const rows = all<ListedSend>(
      `SELECT s.*, u.email AS email FROM sends s LEFT JOIN users u ON u.id = s.user_id
       ${WHERE[filter]} ORDER BY s.created_at DESC, s.id DESC LIMIT ? OFFSET ?`,
      limit,
      offset,
    );
    const count = get<{ n: number }>(`SELECT COUNT(*) AS n FROM sends s ${WHERE[filter]}`)?.n ?? 0;
    const t = get<{ kept: number; bytes: number; reported: number; hidden: number }>(
      `SELECT COUNT(*) AS kept, COALESCE(SUM(size), 0) AS bytes,
              COALESCE(SUM(CASE WHEN reports > 0 THEN 1 ELSE 0 END), 0) AS reported,
              COALESCE(SUM(hidden), 0) AS hidden
       FROM sends`,
    );
    const body: AdminSends = {
      sends: rows.map(rowOf),
      count,
      totals: {
        kept: t?.kept ?? 0,
        bytes: t?.bytes ?? 0,
        cap: config.send.filesMax,
        reported: t?.reported ?? 0,
        hidden: t?.hidden ?? 0,
      },
    };
    return c.json(body);
  });

  app.post("/api/admin/sends/:token/hide", (c) => {
    const admin = requireAdmin(c);
    const row = sendParam(c);
    run("UPDATE sends SET hidden = 1 WHERE id = ?", row.id);
    logAdmin(admin, "send.hide", row.name, row.token);
    return c.body(null, 204);
  });

  app.post("/api/admin/sends/:token/unhide", (c) => {
    const admin = requireAdmin(c);
    const row = sendParam(c);
    // the reports go too: the send was hidden for them, and an admin has now looked
    run("UPDATE sends SET hidden = 0, reports = 0 WHERE id = ?", row.id);
    logAdmin(admin, "send.unhide", row.name, row.token);
    return c.body(null, 204);
  });

  app.delete("/api/admin/sends/:token", async (c) => {
    const admin = requireAdmin(c);
    const row = sendParam(c);
    await dropSend(row);
    logAdmin(admin, "send.delete", row.name, `${row.token}, ${formatBytes(row.size)}`);
    return c.body(null, 204);
  });
}
