// The admin page's Revenue from Stripe (GET /api/admin/payments): every payment Stripe took in the
// period, and every subscription paying now, each with the account it belongs to. Stripe is where
// the money is counted. The webhook (billing.ts) keeps only what the app needs (Plus on an account,
// credit on a balance), and never hears of a donation link's renewals, so the tab reads Stripe itself.
//
// A payment is a paid invoice (a subscription's first payment or a later one: Plus, or a monthly
// gift from a donation link) or a paid one-off Checkout (a one-off gift, or AI credit). A gift is
// what a donation link sold (metadata kind "donation", on the link's subscriptions too); every
// other subscription is Plus. The account is found by its own link to the payment first (the
// account that paid, its Stripe customer, its subscription), else by the same email: a donation
// link makes a customer of its own, with no account on it.

import type { Hono } from "hono";
import type { AdminPayer, AdminPayment, AdminPaymentKind, AdminPayments, AdminSubscription } from "../../web/src/platform/protocol.ts";
import { dayBefore, nextDay, requireAdmin } from "./admin.ts";
import { stripeGet } from "./billing.ts";
import { config } from "./config.ts";
import { get } from "./db.ts";
import { DAY, nowIso } from "./util.ts";

/** Stripe is read again after this; the tab is opened now and then, and switching tabs shouldn't ask each time */
const CACHE_MS = 60_000;
/** each list stops here (100 a page) */
const MAX_ROWS = 2000;
/** subscriptions Stripe counts as paying now */
const LIVE = new Set(["active", "trialing", "past_due"]);
/** currencies Stripe counts in whole units, not hundredths */
const ZERO_DECIMAL = new Set(["bif", "clp", "djf", "gnf", "jpy", "kmf", "krw", "mga", "pyg", "rwf", "ugx", "vnd", "vuv", "xaf", "xof", "xpf"]);

type Obj = Record<string, unknown>;

const cache = new Map<number, { readonly at: number; readonly value: Promise<AdminPayments> }>();

function obj(v: unknown): Obj {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : {};
}

function str(v: unknown): string | null {
  return typeof v === "string" && v !== "" ? v : null;
}

function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
}

/** An id, whether Stripe gave it as a string or as the object expanded. */
function idOf(v: unknown): string | null {
  return str(v) ?? str(obj(v).id);
}

/** Stripe's smallest units in the currency's own: pence to pounds. */
function units(amount: number, currency: string): number {
  return ZERO_DECIMAL.has(currency.toLowerCase()) ? amount : amount / 100;
}

function iso(seconds: unknown): string | null {
  return typeof seconds === "number" && seconds > 0 ? new Date(seconds * 1000).toISOString() : null;
}

/** Every row of a Stripe list, a page at a time, up to MAX_ROWS. */
async function list(path: string, params: readonly [string, string][]): Promise<Obj[]> {
  const out: Obj[] = [];
  let after: string | null = null;
  while (out.length < MAX_ROWS) {
    const q = new URLSearchParams([...params.map(([k, v]) => [k, v]), ["limit", "100"]]);
    if (after) q.set("starting_after", after);
    const page = await stripeGet(`${path}?${q}`);
    const data = Array.isArray(page.data) ? (page.data as Obj[]) : [];
    out.push(...data);
    const last = data.at(-1);
    if (page.has_more !== true || !last) break;
    after = idOf(last);
  }
  return out;
}

type UserLite = { id: string; name: string; email: string };

/** The account a payment belongs to: by the account's own link to it, else by the same email. */
function payerOf(ref: { userId?: string | null; subscription?: string | null; customer?: string | null; email?: string | null }): AdminPayer {
  const pick = (where: string, value: string | null | undefined): UserLite | undefined =>
    value ? get<UserLite>(`SELECT id, name, email FROM users WHERE ${where} LIMIT 1`, value) : undefined;
  const own = pick("id = ?", ref.userId) ?? pick("stripe_subscription_id = ?", ref.subscription) ?? pick("stripe_customer_id = ?", ref.customer);
  if (own) return { user: own, by: "account", email: ref.email ?? own.email };
  const same = pick("lower(email) = lower(?)", ref.email);
  return same ? { user: same, by: "email", email: ref.email ?? same.email } : { user: null, by: null, email: ref.email ?? null };
}

/** A gift (what a donation link sold) or Plus (every other subscription). */
function subscriptionKind(metadata: unknown): "plus" | "gift" {
  return obj(metadata).kind === "donation" ? "gift" : "plus";
}

function intervalOf(price: unknown): "month" | "year" | null {
  const i = obj(obj(price).recurring).interval;
  return i === "year" ? "year" : i === "month" ? "month" : null;
}

async function read(days: number): Promise<AdminPayments> {
  const from = Math.floor(Date.parse(`${dayBefore(days - 1)}T00:00:00Z`) / 1000);
  const end = Math.floor(Date.parse(`${nextDay(dayBefore(0))}T00:00:00Z`) / 1000);
  const inPeriod: [string, string][] = [
    ["created[gte]", String(from)],
    ["created[lt]", String(end)],
  ];
  const [subs, invoices, sessions, refunds] = await Promise.all([
    list("/subscriptions", [
      ["status", "all"],
      ["expand[]", "data.customer"],
    ]),
    list("/invoices", [["status", "paid"], ["expand[]", "data.payments"], ...inPeriod]),
    list("/checkout/sessions", [["status", "complete"], ...inPeriod]),
    // a refund made since the period began, of a payment in it
    list("/refunds", [["created[gte]", String(from)]]),
  ]);

  const subById = new Map(subs.map((s) => [idOf(s), s] as const));
  const refundedBy = new Map<string, number>();
  for (const r of refunds) {
    const pi = idOf(r.payment_intent);
    if (pi && r.status !== "failed" && r.status !== "canceled") refundedBy.set(pi, (refundedBy.get(pi) ?? 0) + num(r.amount));
  }

  const payments: AdminPayment[] = [];
  for (const inv of invoices) {
    const paid = num(inv.amount_paid);
    if (paid <= 0) continue;
    const currency = str(inv.currency) ?? "gbp";
    const details = obj(obj(inv.parent).subscription_details);
    const subId = idOf(details.subscription) ?? idOf(inv.subscription);
    const sub = subId ? subById.get(subId) : undefined;
    const item = obj((obj(sub?.items).data as unknown[] | undefined)?.[0]);
    // a subscription's own metadata, or the copy the invoice carries when the subscription isn't in the list
    const kind: AdminPaymentKind = subId ? subscriptionKind(sub ? sub.metadata : details.metadata) : "other";
    const line = obj((obj(inv.lines).data as unknown[] | undefined)?.[0]);
    const period = obj(line.period);
    const interval = intervalOf(item.price) ?? (subId ? (num(period.end) - num(period.start) > 40 * (DAY / 1000) ? "year" : "month") : null);
    const intents = ((obj(inv.payments).data as unknown[] | undefined) ?? []).map((p) => idOf(obj(obj(p).payment).payment_intent)).filter((p): p is string => p !== null);
    const refunded = intents.reduce((s, pi) => s + (refundedBy.get(pi) ?? 0), 0);
    payments.push({
      id: idOf(inv) ?? "",
      at: iso(obj(inv.status_transitions).paid_at) ?? iso(inv.created) ?? nowIso(),
      kind,
      interval,
      renewal: inv.billing_reason !== "subscription_create",
      amount: units(paid, currency),
      refunded: units(Math.min(refunded, paid), currency),
      currency,
      payer: payerOf({ subscription: subId, customer: idOf(inv.customer), email: str(inv.customer_email) ?? str(obj(obj(sub?.customer)).email) }),
    });
  }
  for (const s of sessions) {
    // a subscription's first payment is its invoice, above
    if (s.mode !== "payment" || s.payment_status !== "paid") continue;
    const total = num(s.amount_total);
    if (total <= 0) continue;
    const currency = str(s.currency) ?? "gbp";
    const metadata = obj(s.metadata);
    const kind: AdminPaymentKind = metadata.kind === "ai_credit" ? "credit" : metadata.kind === "donation" || str(s.payment_link) ? "gift" : "other";
    const pi = idOf(s.payment_intent);
    payments.push({
      id: idOf(s) ?? "",
      at: iso(s.created) ?? nowIso(),
      kind,
      interval: null,
      renewal: false,
      amount: units(total, currency),
      refunded: units(Math.min(pi ? (refundedBy.get(pi) ?? 0) : 0, total), currency),
      currency,
      payer: payerOf({ userId: str(s.client_reference_id), customer: idOf(s.customer), email: str(obj(s.customer_details).email) ?? str(s.customer_email) }),
    });
  }
  payments.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));

  const now = nowIso();
  const subscriptions: AdminSubscription[] = [];
  for (const s of subs) {
    if (!LIVE.has(String(s.status))) continue;
    const item = obj((obj(s.items).data as unknown[] | undefined)?.[0]);
    const price = obj(item.price);
    const currency = str(price.currency) ?? str(s.currency) ?? "gbp";
    const kind = subscriptionKind(s.metadata);
    const id = idOf(s) ?? "";
    const customer = obj(s.customer);
    const payer = payerOf({ subscription: id, customer: idOf(s.customer), email: str(customer.email) });
    const linked =
      kind === "plus" && get<{ n: number }>("SELECT COUNT(*) AS n FROM users WHERE stripe_subscription_id = ? AND supporter_until > ?", id, now)?.n === 1;
    const ending = s.cancel_at_period_end === true || typeof s.cancel_at === "number";
    subscriptions.push({
      id,
      kind,
      interval: intervalOf(price) ?? "month",
      amount: units(num(price.unit_amount) * (num(item.quantity) || 1), currency),
      currency,
      status: String(s.status),
      since: iso(s.start_date) ?? iso(s.created) ?? now,
      next: (ending ? iso(s.cancel_at) : null) ?? iso(item.current_period_end) ?? iso(s.current_period_end),
      ending,
      payer,
      linked,
    });
  }
  subscriptions.sort((a, b) => (a.kind === b.kind ? (a.since < b.since ? 1 : -1) : a.kind === "plus" ? -1 : 1));

  const given = get<{ n: number }>("SELECT COUNT(*) AS n FROM users WHERE supporter_until > ? AND stripe_subscription_id IS NULL", now)?.n ?? 0;
  return { days, stripe: true, payments, subscriptions, givenPlus: given, at: now };
}

/** The period's payments and the subscriptions now, read from Stripe at most once a minute per period. */
export function adminPayments(days: number): Promise<AdminPayments> {
  if (!config.stripe) {
    const given = get<{ n: number }>("SELECT COUNT(*) AS n FROM users WHERE supporter_until > ? AND stripe_subscription_id IS NULL", nowIso())?.n ?? 0;
    return Promise.resolve({ days, stripe: false, payments: [], subscriptions: [], givenPlus: given, at: nowIso() });
  }
  const hit = cache.get(days);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = read(days);
  cache.set(days, { at: Date.now(), value });
  // a failed read is asked again next time, not kept for a minute
  value.catch(() => {
    if (cache.get(days)?.value === value) cache.delete(days);
  });
  return value;
}

export function registerAdminPayments(app: Hono): void {
  app.get("/api/admin/payments", async (c) => {
    requireAdmin(c);
    const n = Number(c.req.query("days") ?? 30);
    const days = Number.isInteger(n) && n >= 1 && n <= 365 ? n : 30;
    return c.json(await adminPayments(days));
  });
}
