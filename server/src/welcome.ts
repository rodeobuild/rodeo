// Welcome credit: the AI credit each new account starts with, which the admin page sets (admin.ts),
// and the daily cap on it. Once today's welcome grants (UTC) reach the cap, new accounts get none
// until the next day. The grants are the ledger's own rows (ref "welcome"), so the count is exact.
// GET /api/config says what the next account gets (settings.ts), so the editor can say it on screen.

import type { AdminSettings, AdminWelcomeLimit } from "../../web/src/platform/protocol.ts";
import { config } from "./config.ts";
import { get } from "./db.ts";

/** how many accounts a day (UTC) get the welcome credit, when the admin sets no cap */
export const WELCOME_DAILY_LIMIT = 25;
/** the settings key the cap is kept under */
export const WELCOME_LIMIT_KEY = "welcome_daily_limit";

/** The admin's welcome credit (admin.ts, setting "admin") and its daily cap (setting "welcome_daily_limit"). */
export function welcomeSettings(): { credit: number; dailyLimit: number } {
  const credit = get<{ value_json: string }>("SELECT value_json FROM settings WHERE key = ?", "admin");
  const limit = get<{ value_json: string }>("SELECT value_json FROM settings WHERE key = ?", WELCOME_LIMIT_KEY);
  const amount = credit ? (JSON.parse(credit.value_json) as Partial<AdminSettings>).welcomeCredit : undefined;
  const cap = limit ? (JSON.parse(limit.value_json) as Partial<AdminWelcomeLimit>).welcomeDailyLimit : undefined;
  return { credit: typeof amount === "number" ? amount : 0, dailyLimit: typeof cap === "number" ? cap : WELCOME_DAILY_LIMIT };
}

/** How many welcome grants were made today (UTC). */
export function welcomeGrantsToday(): number {
  const midnight = `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`;
  return get<{ n: number }>("SELECT COUNT(*) AS n FROM ai_ledger WHERE kind = 'grant' AND ref = 'welcome' AND created_at >= ?", midnight)?.n ?? 0;
}

/**
 * The credit the next new account gets, in the credit's currency: the admin's amount, or 0 when
 * credit is off, the amount is 0, or today's cap of welcome grants is used up.
 */
export function welcomeCreditNow(): number {
  if (!config.credit) return 0;
  const { credit, dailyLimit } = welcomeSettings();
  if (credit <= 0) return 0;
  return welcomeGrantsToday() < dailyLimit ? credit : 0;
}
