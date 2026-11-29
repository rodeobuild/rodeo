// Whether mail from this server is getting out. mail.ts tells how each send ended; this keeps the
// last time one went and the last time one failed (in the settings table, so a restart keeps
// them) for the admin page's System tab, and files an error report for each failure. Sign-in
// links, invites and the admins' own error emails all go by mail, so when it stops nothing else
// says so: the report shows on the admin page's Errors tab whether or not its email arrives.

import type { MailHealth } from "../../web/src/platform/protocol.ts";
import { config } from "./config.ts";
import { type MailResult, onMailResult } from "./mail.ts";
import { fileReport } from "./reports.ts";
import { saveSetting, setting } from "./settings.ts";
import { nowIso } from "./util.ts";

const KEY = "mail_health";

type Kept = Omit<MailHealth, "via">;

const NEVER: Kept = { lastSentAt: null, lastFailedAt: null, lastError: null, failedInARow: 0 };

function kept(): Kept {
  return { ...NEVER, ...(setting<Partial<Kept>>(KEY) ?? {}) };
}

export function mailHealth(): MailHealth {
  return { via: config.mailApi ? "api" : config.smtpUrl ? "smtp" : "log", ...kept() };
}

function note(result: MailResult): void {
  const was = kept();
  if (result.ok) {
    saveSetting(KEY, { ...was, lastSentAt: nowIso(), failedInARow: 0 });
    return;
  }
  saveSetting(KEY, { ...was, lastFailedAt: nowIso(), lastError: result.error, failedInARow: was.failedInARow + 1 });
  // One group for every failure, whatever the cause. Its email to the admins is itself a send:
  // when that fails too it lands here again, where the group has been told of today and stops.
  fileReport({ kind: "server", area: "mail", message: "An email could not be sent", details: { error: result.error } }, null, null);
}

/** Starts keeping how sends end. Call once at start-up, after the database is open. */
export function watchMail(): void {
  onMailResult(note);
}
