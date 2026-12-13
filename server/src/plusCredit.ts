// Rodeo Plus credit: the AI and render credit a Plus member is given each month. Only a member whose
// Plus comes from a Stripe subscription on one of the prices configured now gets it (not a comped
// plan, not a subscription on an old price). The first amount is given when Plus starts, then one on
// the same day of each following month for as long as supporter_until is in the future. A member who
// turned renewal off keeps the months already paid for (a yearly member's other eleven), but gets no
// month on the day the plan ends. Each month is one row in plus_credit_grants, so a month is never
// granted twice, whatever calls this and however often.

import { addCredit, MICRO } from "./credit.ts";
import { all, get, run, tx } from "./db.ts";
import { nowIso } from "./util.ts";
import { config } from "./config.ts";

/** Far more months than any plan runs: a guard on the loop, not a limit anyone reaches. */
const MAX_MONTHS = 1200;

/**
 * How near the plan's end a month's day may fall and still count as "the day it ends" (Stripe's period
 * end and this file's month sum can differ by a leap day): such a month belongs to the renewal.
 */
const END_SLACK = 2 * 24 * 60 * 60 * 1000;

interface PlusRow {
  supporter_until: string | null;
  stripe_subscription_id: string | null;
  supporter_price: string | null;
  supporter_since: string | null;
  supporter_renews: number | null;
}

/** The day `from` plus `months`, on the same day of the month (the last day when it is short), in UTC. */
export function addMonthsUtc(from: number, months: number): Date {
  const d = new Date(from);
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1, d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds()));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d.getUTCDate(), lastDay));
  return target;
}

/** The month a grant is for, "2026-12" (UTC): each monthly date falls in its own month, so it is unique. */
function periodOf(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}

/**
 * The member's Plus credit terms at `now`: the amount, when Plus started and when it runs to; null
 * when the member gets none (credit off, no subscription, another price, or Plus has ended).
 */
function plusTerms(userId: string, now: number): { amount: number; since: number; until: number; renews: boolean } | null {
  const amount = config.plusCredit;
  const s = config.stripe;
  if (amount <= 0 || !s || !config.credit) return null;
  const row = get<PlusRow>("SELECT supporter_until, stripe_subscription_id, supporter_price, supporter_since, supporter_renews FROM users WHERE id = ?", userId);
  if (!row?.stripe_subscription_id || !row.supporter_price || !row.supporter_since || !row.supporter_until) return null;
  if (row.supporter_price !== s.monthly && row.supporter_price !== s.yearly) return null;
  const since = Date.parse(row.supporter_since);
  const until = Date.parse(row.supporter_until);
  if (!Number.isFinite(since) || !Number.isFinite(until) || until <= now) return null;
  return { amount, since, until, renews: row.supporter_renews !== 0 };
}

/**
 * Whether a month's day is one the plan covers. A plan that renews covers every month to come (a month
 * is only ever given while supporter_until is still ahead, so a renewal that fails stops them); one set
 * to end covers the months before its end, and not the day it ends.
 */
function paidFor(due: number, terms: { until: number; renews: boolean }): boolean {
  return terms.renews || due <= terms.until - END_SLACK;
}

/**
 * Gives the member each month's Plus credit that is due at `now` and not yet given (a catch-up when
 * a tick or webhook was late). Resolves with how many months were given now.
 */
export function grantDuePlusCredit(user: { id: string }, now: Date = new Date()): number {
  const terms = plusTerms(user.id, now.getTime());
  if (!terms) return 0;
  const micro = Math.round(terms.amount * MICRO);
  return tx(() => {
    let granted = 0;
    for (let k = 0; k < MAX_MONTHS; k++) {
      const due = addMonthsUtc(terms.since, k);
      if (due.getTime() > now.getTime()) break;
      if (!paidFor(due.getTime(), terms)) break;
      const period = periodOf(due);
      if (get("SELECT 1 AS x FROM plus_credit_grants WHERE user_id = ? AND period = ?", user.id, period)) continue;
      // no balance row means no such user: nothing to give
      if (addCredit(user.id, "grant", micro, { ref: `plus:${period}`, note: "Rodeo Plus credit" }) === null) break;
      run("INSERT INTO plus_credit_grants (user_id, period, amount, created_at) VALUES (?, ?, ?, ?)", user.id, period, micro, nowIso());
      granted++;
    }
    return granted;
  });
}

/** The next month's Plus credit the member is due, as an amount and the ISO time it is given; null when none is. */
export function nextPlusCredit(userId: string, now: Date = new Date()): { amount: number; at: string } | null {
  const terms = plusTerms(userId, now.getTime());
  if (!terms) return null;
  for (let k = 0; k < MAX_MONTHS; k++) {
    const due = addMonthsUtc(terms.since, k);
    if (due.getTime() <= now.getTime()) continue;
    // a renewing subscription's next month falls on supporter_until itself: its renewal moves that date on
    if (!paidFor(due.getTime(), terms)) return null;
    return { amount: terms.amount, at: due.toISOString() };
  }
  return null;
}

/** The housekeeping tick: gives every paying member the months now due. Resolves with how many were given. */
export function grantAllDuePlusCredit(now: Date = new Date()): number {
  if (config.plusCredit <= 0) return 0;
  const members = all<{ id: string }>(
    "SELECT id FROM users WHERE stripe_subscription_id IS NOT NULL AND supporter_price IS NOT NULL AND supporter_until > ?",
    now.toISOString(),
  );
  let granted = 0;
  for (const m of members) granted += grantDuePlusCredit(m, now);
  return granted;
}
