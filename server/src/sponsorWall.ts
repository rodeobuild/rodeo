// The sponsor wall (rodeo.build/sponsors, web/sponsors.html): the main sponsor, the website sponsors'
// logos, and the names of people who gave, monthly gifts apart from one-off ones. A name is only ever
// there because its giver typed it into the optional field on the donation page: Stripe's webhook
// brings it with the paid checkout (billing.ts), it waits, and an admin says yes before anyone sees it.
// A monthly gift that stops moves its name to the one-off ones. Amounts are never kept or shown.

import type { Hono } from "hono";
import type { AdminWallName, SponsorWall, WallKind } from "../../web/src/platform/protocol.ts";
import { requireAdmin } from "./admin.ts";
import { logAdmin } from "./adminLog.ts";
import { config } from "./config.ts";
import { all, get, run } from "./db.ts";
import { readJson } from "./http.ts";
import { sendMail } from "./mail.ts";
import { fundingNow, sponsorContactNow, sponsorLogosNow, sponsorNow } from "./settings.ts";
import { cleanLine, fail, newId, nowIso } from "./util.ts";

/** the key of the donation links' optional text field in Stripe (docs/SETUP.md) */
export const WALL_FIELD = "wallname";
const NAME_MAX = 40;

const COLUMNS = "id, name, kind, status, created_at AS at, ended_at AS ended";
const STATUSES = ["waiting", "shown", "hidden"] as const;

/** A name as the wall shows it: one line, without the marks that turn the text around it the other way. */
function wallName(v: unknown): string {
  return typeof v === "string" ? cleanLine(v.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "").replace(/\s+/g, " "), NAME_MAX) : "";
}

/** The name typed on the donation page, or "" when it was left empty (or the link has no such field). */
function nameTyped(session: Record<string, unknown>): string {
  const fields: unknown[] = Array.isArray(session.custom_fields) ? session.custom_fields : [];
  for (const f of fields as { key?: unknown; text?: { value?: unknown } | null }[]) {
    if (f?.key === WALL_FIELD) return wallName(f.text?.value);
  }
  return "";
}

/** Keeps the name that came with a paid gift, to wait for an admin's yes. The same checkout told twice is kept once. */
export function wallNameFromGift(session: Record<string, unknown>): void {
  const name = nameTyped(session);
  if (!name || typeof session.id !== "string") return;
  const subscription = typeof session.subscription === "string" ? session.subscription : null;
  const kind: WallKind = subscription ? "month" : "once";
  if (get("SELECT 1 FROM sponsor_names WHERE id = ?", session.id)) return;
  run(
    "INSERT INTO sponsor_names (id, name, kind, status, subscription_id, created_at) VALUES (?, ?, ?, 'waiting', ?, ?)",
    session.id,
    name,
    kind,
    subscription,
    nowIso(),
  );
  const text = [`${name} (${kind === "month" ? "every month" : "one-off"}) would like to be on the sponsor wall.`, "", `Show it or hide it: ${config.publicUrl}/admin#funding`, ""].join("\n");
  for (const to of config.admins) {
    sendMail(to, `For the sponsor wall: ${name}`, text).catch((e: unknown) => console.error("[wall] could not email the admins:", e));
  }
}

/** A monthly gift stopped, or runs again: its name goes to the one-off ones, or back. */
export function wallGiftChanged(subscriptionId: string, running: boolean): void {
  if (running) run("UPDATE sponsor_names SET kind = 'month', ended_at = NULL WHERE subscription_id = ? AND ended_at IS NOT NULL", subscriptionId);
  else run("UPDATE sponsor_names SET kind = 'once', ended_at = ? WHERE subscription_id = ? AND kind = 'month'", nowIso(), subscriptionId);
}

function namesOf(kind: WallKind): string[] {
  return all<{ name: string }>("SELECT name FROM sponsor_names WHERE status = 'shown' AND kind = ? ORDER BY created_at, rowid", kind).map((r) => r.name);
}

function rowOf(id: string): AdminWallName {
  return get<AdminWallName>(`SELECT ${COLUMNS} FROM sponsor_names WHERE id = ?`, id) ?? fail(404, "That name is not here any more", "not_found");
}

function kindOf(v: unknown): WallKind {
  return v === "month" || v === "once" ? v : fail(400, "A name is there every month or as a one-off");
}

export function registerSponsorWall(app: Hono): void {
  app.get("/api/sponsors", (c) => {
    const wall: SponsorWall = {
      sponsor: sponsorNow(),
      logos: sponsorLogosNow(),
      monthly: namesOf("month"),
      once: namesOf("once"),
      contact: sponsorContactNow(),
      donate: fundingNow() !== null,
    };
    return c.json(wall);
  });

  app.get("/api/admin/wall", (c) => {
    requireAdmin(c);
    return c.json({ names: all<AdminWallName>(`SELECT ${COLUMNS} FROM sponsor_names ORDER BY created_at DESC, rowid DESC`) });
  });

  // A name an admin adds by hand is on the wall at once.
  app.post("/api/admin/wall", async (c) => {
    const admin = requireAdmin(c);
    const body = await readJson(c);
    const name = wallName(body.name);
    if (!name) fail(400, "Enter a name");
    const id = newId();
    run("INSERT INTO sponsor_names (id, name, kind, status, created_at) VALUES (?, ?, ?, 'shown', ?)", id, name, kindOf(body.kind), nowIso());
    logAdmin(admin, "wall.add", name);
    return c.json({ name: rowOf(id) });
  });

  app.patch("/api/admin/wall/:id", async (c) => {
    const admin = requireAdmin(c);
    const row = rowOf(c.req.param("id"));
    const body = await readJson(c);
    const name = body.name === undefined ? row.name : wallName(body.name);
    if (!name) fail(400, "Enter a name");
    const kind = body.kind === undefined ? row.kind : kindOf(body.kind);
    const status = body.status === undefined ? row.status : (STATUSES.find((s) => s === body.status) ?? fail(400, "A name is waiting, shown or hidden"));
    // moved by hand: the gift's own end no longer says where the name goes
    run("UPDATE sponsor_names SET name = ?, kind = ?, status = ?, ended_at = ? WHERE id = ?", name, kind, status, kind === row.kind ? row.ended : null, row.id);
    if (status !== row.status) logAdmin(admin, status === "shown" ? "wall.show" : "wall.hide", name);
    else if (name !== row.name || kind !== row.kind) logAdmin(admin, "wall.edit", name, name === row.name ? null : `was ${row.name}`);
    return c.json({ name: rowOf(row.id) });
  });

  app.delete("/api/admin/wall/:id", (c) => {
    const admin = requireAdmin(c);
    const row = rowOf(c.req.param("id"));
    run("DELETE FROM sponsor_names WHERE id = ?", row.id);
    logAdmin(admin, "wall.delete", row.name);
    return c.json({ ok: true });
  });
}
