// The admin page's Revenue: the money Stripe took in the period (Rodeo Plus, gifts monthly and
// one-off, AI credit), each payment with the account and email it came from, and the subscriptions
// paying now (adminPayments.ts reads Stripe); then the AI credit's money a day (bought, taken for
// use, what the model providers charged, and the margin between them), the agents' use by model,
// cloud renders, and the accounts that used the most credit. Fetched each time the tab opens.

import { h } from "../app/dom.ts";
import { adminApi } from "../platform/api.ts";
import type { AdminPayer, AdminPayment, AdminPayments, AdminRevenue, AdminSubscription } from "../platform/protocol.ts";
import { lineChart, type Point } from "./charts.ts";
import { type AdminContext, updatedNow } from "./context.ts";
import { count, day, minutes, money, share, usd } from "./format.ts";
import { emptyView, errorView, loaded, periodName, section, tile, tiles } from "./ui.ts";
import "./revenue.css";

/** A fraction as a percentage, with the minus sign the rest of the page uses: "38%", "−3%". */
function percent(p: number): string {
  const r = Math.round(p * 100);
  return `${r < 0 ? "−" : ""}${Math.abs(r)}%`;
}

/** What use brought in over what the providers charged, as a share of what use brought in; null with nothing taken. */
function marginOf(charged: number, cost: number): number | null {
  return charged > 0 ? (charged - cost) / charged : null;
}

/**
 * The providers' dollars in the credit's currency, at the server's rate (the margin's cost over
 * the dollars it came from). Without a total to take the rate from, the dollars stay as they are.
 */
function rateOf(d: AdminRevenue): number {
  const dollars = d.daily.reduce((s, x) => s + x.costUsd, 0);
  return d.margin && dollars > 0 ? d.margin.cost / dollars : 1;
}

/** The period under a section's title: "Over the last week". */
function since(days: number): string {
  return `Over the last ${periodName(days)}`;
}

/** A tile whose value is in the bad colour when `bad`. */
function badValue(t: HTMLElement, bad: boolean): HTMLElement {
  if (bad) t.querySelector(".adm-tile-value")?.classList.add("adm-rev-bad");
  return t;
}

/** Rodeo Plus from the accounts alone: where Stripe can't be read. */
function plusSection(d: AdminRevenue): HTMLElement {
  const p = d.plus;
  return section(
    "Rodeo Plus",
    null,
    tiles(
      tile({ label: "Paying", value: count(p.paid), note: `${p.monthlyLabel} or ${p.yearlyLabel}` }),
      tile({ label: "Given by admins", value: count(p.given) }),
    ),
  );
}

/** The currency most of the money is in (the tiles add up only one); the credit's with none. */
function mainCurrency(m: AdminPayments, fallback: string | null): string {
  const n = new Map<string, number>();
  for (const x of [...m.payments, ...m.subscriptions]) n.set(x.currency, (n.get(x.currency) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? fallback ?? "gbp";
}

/** A subscription's money a month: a year's is a twelfth. */
function perMonth(s: AdminSubscription): number {
  return s.interval === "year" ? s.amount / 12 : s.amount;
}

/** "Plus, yearly", "Monthly gift", "One-off gift", "AI credit". */
function paymentFor(p: AdminPayment): string {
  if (p.kind === "plus") return p.interval === "year" ? "Plus, yearly" : "Plus, monthly";
  if (p.kind === "gift") return p.interval === "year" ? "Yearly gift" : p.interval === "month" ? "Monthly gift" : "One-off gift";
  if (p.kind === "credit") return "AI credit";
  return "Other";
}

function badge(text: string, cls = "", title?: string): HTMLElement {
  return h("span", { cls: cls ? `adm-badge ${cls}` : "adm-badge", text, title });
}

/** The account's name with the email Stripe has under it, and a badge when no account owns it outright. */
function payerCell(p: AdminPayer): HTMLElement {
  const email = p.email ?? p.user?.email ?? "";
  const name = p.user?.name || null;
  return h(
    "td",
    {},
    h(
      "span",
      { cls: "adm-rev-who" },
      h("span", { text: name ?? (email || "Unknown") }),
      name && email ? h("span", { cls: "adm-rev-email", text: email }) : null,
      p.by === "email"
        ? h("span", { cls: "adm-badges" }, badge("Same email", "", "Found by its email: this payment isn't linked to the account itself"))
        : p.by === null
          ? h("span", { cls: "adm-badges" }, badge("No account", "", "No account has this email"))
          : null,
    ),
  );
}

function table(heads: readonly (string | readonly [string, string])[], rows: HTMLElement[]): HTMLElement {
  return h(
    "div",
    { cls: "adm-card adm-table-card" },
    h(
      "div",
      { cls: "adm-table-wrap" },
      h(
        "table",
        { cls: "adm-table" },
        h("thead", {}, h("tr", {}, ...heads.map((x) => (typeof x === "string" ? h("th", { text: x }) : h("th", { cls: x[1], text: x[0] }))))),
        h("tbody", {}, ...rows),
      ),
    ),
  );
}

function moneySection(m: AdminPayments, d: AdminRevenue): HTMLElement {
  const cur = mainCurrency(m, d.currency);
  const pays = m.payments.filter((p) => p.currency === cur);
  const subs = m.subscriptions.filter((s) => s.currency === cur);
  const sum = (list: readonly AdminPayment[]): number => list.reduce((n, p) => n + p.amount - p.refunded, 0);
  const plus = subs.filter((s) => s.kind === "plus");
  const gifts = subs.filter((s) => s.kind === "gift");
  const plusMonthly = plus.reduce((n, s) => n + perMonth(s), 0);
  const giftsMonthly = gifts.reduce((n, s) => n + perMonth(s), 0);
  const refunded = pays.reduce((n, p) => n + p.refunded, 0);
  const once = pays.filter((p) => p.kind === "gift" && p.interval === null);
  const yearly = plus.filter((s) => s.interval === "year").length;
  const plusNote = [`${count(plus.length - yearly)} monthly, ${count(yearly)} yearly`, ...(m.givenPlus > 0 ? [`${count(m.givenPlus)} more given by admins`] : [])].join(" · ");
  const unlinked = plus.filter((s) => !s.linked).length;
  return section(
    "Money in",
    `${since(d.days)}, from Stripe`,
    tiles(
      tile({ label: "Taken in", value: money(sum(pays), cur), note: `${count(pays.length)} payments${refunded > 0 ? ` · ${money(refunded, cur)} refunded` : ""}` }),
      tile({ label: "Each month now", value: money(plusMonthly + giftsMonthly, cur), note: `Plus ${money(plusMonthly, cur)} · gifts ${money(giftsMonthly, cur)}` }),
      badValue(tile({ label: "Paying for Plus", value: count(plus.length), note: plusNote }), unlinked > 0),
      tile({ label: "Monthly gifts", value: count(gifts.length), note: `${money(giftsMonthly, cur)} a month` }),
      tile({ label: "One-off gifts", value: money(sum(once), cur), note: `${count(once.length)} in this period` }),
    ),
    unlinked > 0
      ? h("p", { cls: "adm-error", text: `${unlinked === 1 ? "1 Plus subscription has" : `${unlinked} Plus subscriptions have`} no account with Plus from it. See Paying now.` })
      : null,
  );
}

function paymentsSection(m: AdminPayments): HTMLElement {
  const rows = m.payments.map((p) =>
    h(
      "tr",
      {},
      h("td", { cls: "adm-rev-when", text: day(p.at) }),
      payerCell(p.payer),
      h("td", {}, paymentFor(p), p.renewal ? h("span", { cls: "adm-rev-email", text: " · renewal" }) : null),
      h(
        "td",
        { cls: "num" },
        money(p.amount, p.currency),
        p.refunded > 0 ? h("span", { cls: "adm-rev-bad adm-rev-refund", text: ` ${money(p.refunded, p.currency)} refunded` }) : null,
      ),
    ),
  );
  return section(
    "Payments",
    since(m.days),
    rows.length === 0 ? emptyView("No payments in this period.") : table(["Date", "From", "For", ["Amount", "num"]], rows),
  );
}

function subscriptionsSection(m: AdminPayments): HTMLElement {
  const rows = m.subscriptions.map((s) => {
    const what = s.kind === "plus" ? (s.interval === "year" ? "Plus, yearly" : "Plus, monthly") : s.interval === "year" ? "Yearly gift" : "Monthly gift";
    const flags = [
      ...(s.kind === "plus" && !s.linked ? [badge("No account has Plus from it", "danger", "Paid for in Stripe, but no account's Plus follows this subscription")] : []),
      ...(s.status === "past_due" ? [badge("Payment failing", "danger")] : []),
      ...(s.status === "trialing" ? [badge("Trial")] : []),
    ];
    return h(
      "tr",
      {},
      payerCell(s.payer),
      h("td", {}, what, flags.length > 0 ? h("span", { cls: "adm-badges" }, ...flags) : null),
      h("td", { cls: "num", text: `${money(s.amount, s.currency)}/${s.interval}` }),
      h("td", { cls: "adm-rev-when", text: day(s.since) }),
      h("td", { cls: "adm-rev-when", text: s.next ? (s.ending ? `Ends ${day(s.next)}` : day(s.next)) : "–" }),
    );
  });
  return section(
    "Paying now",
    null,
    rows.length === 0 ? emptyView("No Plus or monthly gifts paying now.") : table(["From", "What", ["Amount", "num"], "Since", "Next payment"], rows),
  );
}

function creditSection(d: AdminRevenue, cur: string): HTMLElement {
  const sum = (pick: (x: AdminRevenue["daily"][number]) => number): number => d.daily.reduce((s, x) => s + pick(x), 0);
  const bought = sum((x) => x.topups);
  const taken = sum((x) => x.charged);
  const dollars = sum((x) => x.costUsd);
  const rate = rateOf(d);
  const margin = d.margin ? marginOf(d.margin.charged, d.margin.cost) : null;
  const points: Point[] = d.daily.map((x) => ({ day: x.day, values: { bought: x.topups, taken: x.charged, cost: x.costUsd * rate } }));
  return section(
    "AI credit",
    since(d.days),
    tiles(
      tile({ label: "Bought", value: money(bought, cur), note: "top-ups through Stripe" }),
      tile({ label: "Taken for use", value: money(taken, cur) }),
      tile({ label: "Provider cost", value: usd(dollars), note: "what the model and GPU providers charged for that use" }),
      badValue(
        tile({
          label: "Margin",
          value: margin === null ? "–" : percent(margin),
          note: "what use brought in over what the providers charged, at the server's exchange rate",
        }),
        margin !== null && margin < 0,
      ),
    ),
    lineChart(
      "Credit a day",
      "Provider cost is shown in the credit's currency, at the server's exchange rate.",
      points,
      [
        { key: "bought", label: "Bought", color: "var(--series-1)" },
        { key: "taken", label: "Taken", color: "var(--series-2)" },
        { key: "cost", label: "Provider cost", color: "var(--adm-series-3)" },
      ],
      (n) => money(n, cur),
    ),
  );
}

function marginCell(margin: number | null): HTMLElement {
  return h("td", { cls: margin !== null && margin < 0 ? "num adm-rev-bad" : "num", text: margin === null ? "–" : percent(margin) });
}

function modelsSection(d: AdminRevenue, cur: string): HTMLElement {
  const rate = rateOf(d);
  const sum = (pick: (m: AdminRevenue["models"][number]) => number): number => d.models.reduce((s, m) => s + pick(m), 0);
  const charged = sum((m) => m.charged);
  const cost = sum((m) => m.costUsd);
  const rows = d.models.map((m) =>
    h(
      "tr",
      {},
      h("td", { text: m.model }),
      h("td", { cls: "num", text: count(m.steps) }),
      h("td", { cls: "num", text: count(m.users) }),
      h("td", { cls: "num", text: money(m.charged, cur) }),
      h("td", { cls: "num", text: usd(m.costUsd) }),
      h("td", { cls: "num adm-rev-tokens", text: `${count(m.tokensIn)} / ${count(m.tokensOut)}` }),
      marginCell(marginOf(m.charged, m.costUsd * rate)),
    ),
  );
  const total = h(
    "tr",
    { cls: "adm-rev-total" },
    h("td", { text: "All models" }),
    h("td", { cls: "num", text: count(sum((m) => m.steps)) }),
    // one account can use several models, so the accounts can't be added up
    h("td", { cls: "num", text: "–", title: "An account can use more than one model, so accounts are not added up" }),
    h("td", { cls: "num", text: money(charged, cur) }),
    h("td", { cls: "num", text: usd(cost) }),
    h("td", { cls: "num adm-rev-tokens", text: `${count(sum((m) => m.tokensIn))} / ${count(sum((m) => m.tokensOut))}` }),
    marginCell(marginOf(charged, cost * rate)),
  );
  const body =
    d.models.length === 0
      ? emptyView("No agent use in this period.")
      : h(
          "div",
          { cls: "adm-card adm-table-card" },
          h(
            "div",
            { cls: "adm-table-wrap" },
            h(
              "table",
              { cls: "adm-table" },
              h(
                "thead",
                {},
                h(
                  "tr",
                  {},
                  h("th", { text: "Model" }),
                  h("th", { cls: "num", text: "Steps" }),
                  h("th", { cls: "num", text: "Accounts" }),
                  h("th", { cls: "num", text: "Taken" }),
                  h("th", { cls: "num", text: "Provider cost" }),
                  h("th", { cls: "num adm-rev-tokens", text: "Tokens in / out" }),
                  h("th", { cls: "num", text: "Margin" }),
                ),
              ),
              h("tbody", {}, ...rows, total),
            ),
          ),
        );
  return section("By model", since(d.days), body);
}

function rendersSection(d: AdminRevenue, cur: string): HTMLElement {
  const r = d.renders;
  return section(
    "Cloud renders",
    since(d.days),
    tiles(
      tile({ label: "Jobs", value: count(r.jobs) }),
      tile({ label: "Finished", value: count(r.finished) }),
      tile({ label: "Failed", value: count(r.failed), note: r.jobs > 0 ? `${share(r.failed, r.jobs)} of jobs` : undefined }),
      tile({ label: "GPU time", value: r.gpuSeconds > 0 ? minutes(r.gpuSeconds / 60) : "–" }),
      tile({ label: "Taken", value: money(r.charged, cur) }),
    ),
  );
}

function spendersSection(d: AdminRevenue, cur: string): HTMLElement {
  const body =
    d.topSpenders.length === 0
      ? emptyView("Nobody used credit in this period.")
      : h(
          "div",
          { cls: "adm-card adm-table-card" },
          h(
            "div",
            { cls: "adm-table-wrap" },
            h(
              "table",
              { cls: "adm-table" },
              h("thead", {}, h("tr", {}, h("th", { text: "Name" }), h("th", { cls: "num", text: "Used" }), h("th", { cls: "num", text: "Bought" }))),
              h(
                "tbody",
                {},
                ...d.topSpenders.map((p) =>
                  h(
                    "tr",
                    {},
                    h(
                      "td",
                      {},
                      h(
                        "span",
                        { cls: "adm-rev-who" },
                        h("span", { text: p.name || p.email }),
                        p.name ? h("span", { cls: "adm-rev-email", text: p.email }) : null,
                      ),
                    ),
                    h("td", { cls: "num", text: money(p.spent, cur) }),
                    h("td", { cls: "num", text: money(p.bought, cur) }),
                  ),
                ),
              ),
            ),
          ),
        );
  return section("Top spenders", since(d.days), body);
}

interface Loaded {
  readonly revenue: AdminRevenue;
  /** Stripe's side, or why it couldn't be read: the rest of the tab shows either way */
  readonly money: AdminPayments | Error;
}

/** The money from Stripe; with no Stripe key, or when Stripe couldn't be read, Plus from the accounts. */
function stripeSections(l: Loaded): (HTMLElement | null)[] {
  const m = l.money;
  if (m instanceof Error) return [plusSection(l.revenue), section("Money in", null, errorView(m))];
  if (!m.stripe) return [plusSection(l.revenue)];
  return [moneySection(m, l.revenue), paymentsSection(m), subscriptionsSection(m)];
}

function body(l: Loaded): HTMLElement {
  const d = l.revenue;
  const cur = d.currency;
  if (!cur) {
    return h("div", { cls: "adm-rev-body" }, ...stripeSections(l), emptyView("This server has no AI credit, so there is nothing more to show here."));
  }
  return h("div", { cls: "adm-rev-body" }, ...stripeSections(l), creditSection(d, cur), modelsSection(d, cur), rendersSection(d, cur), spendersSection(d, cur));
}

/** The Revenue tab: the period's money, fetched when the tab opens. */
export function revenueView(ctx: AdminContext): HTMLElement {
  const fetch = async (): Promise<Loaded> => {
    const [revenue, money] = await Promise.all([
      adminApi.revenue(ctx.days),
      adminApi.payments(ctx.days).catch((err: unknown) => (err instanceof Error ? err : new Error(String(err)))),
    ]);
    return { revenue, money };
  };
  return loaded(ctx.signal, fetch, body, { onLoad: () => ctx.updated(updatedNow()) });
}
