// The admin page's Sends tab: the files people sent with Send a file, newest first, with their counts
// and what an admin does with each. Hide takes a send's link down, Unhide puts it back with its
// reports at 0, Delete removes it and its file. The name opens the send's public link in a new tab,
// which is how a moderator looks at the file. Each move loads the list again.

import "./sends.css";
import { h } from "../app/dom.ts";
import { errorMessage } from "../app/toast.ts";
import { adminApi } from "../platform/api.ts";
import type { AdminSendFilter, AdminSendRow, AdminSends } from "../platform/protocol.ts";
import type { AdminContext } from "./context.ts";
import { ago, bytes, count, day, dateTime } from "./format.ts";
import { emptyView, errorView, loadingView, section, tile, tiles } from "./ui.ts";

/** how many rows come at a time */
const PAGE = 100;

const FILTERS: readonly { id: AdminSendFilter; label: string; empty: string }[] = [
  { id: "all", label: "All", empty: "No sends yet." },
  { id: "reported", label: "Reported", empty: "Nothing reported." },
  { id: "hidden", label: "Hidden", empty: "Nothing hidden." },
];

/** The table's columns: a label, and whether its numbers are set on the right. */
const COLUMNS: readonly { label: string; num?: boolean }[] = [
  { label: "Name" },
  { label: "Kind" },
  { label: "Size", num: true },
  { label: "Sent" },
  { label: "Gone" },
  { label: "From" },
  { label: "Opens", num: true },
  { label: "Downloads", num: true },
  { label: "Reports", num: true },
  { label: "" },
];

/** A row's button: danger for deleting, plain for the rest. */
function button(label: string, kind: "danger" | "", onClick: () => void): HTMLButtonElement {
  const b = h("button", { cls: kind ? `adm-btn small ${kind}` : "adm-btn small", text: label, attrs: { type: "button" } });
  b.addEventListener("click", onClick);
  return b;
}

/** Turns a row's buttons off, or back on. */
function setBusy(row: HTMLElement, busy: boolean): void {
  for (const el of row.querySelectorAll<HTMLButtonElement>("button")) el.disabled = busy;
}

/** Who sent it: the account's email, or "Guest". */
function fromOf(s: AdminSendRow): string {
  return s.email ?? "Guest";
}

/** The Sends table's body: one row per send. */
function rowView(s: AdminSendRow, act: (row: HTMLElement, task: () => Promise<void>, done: string) => void): HTMLElement {
  const row = h("tr", {});
  const name = h(
    "span",
    { cls: "adm-sends-name" },
    h("a", { text: s.name, attrs: { href: `/send/${s.token}`, target: "_blank", rel: "noopener", translate: "no" } }),
    s.hidden ? h("span", { cls: "adm-badge danger", text: "Hidden" }) : null,
  );
  const toggle = s.hidden
    ? button("Unhide", "", () => act(row, () => adminApi.unhideSend(s.token), `Unhidden “${s.name}”.`))
    : button("Hide", "", () => act(row, () => adminApi.hideSend(s.token), `Hidden “${s.name}”.`));
  const remove = button("Delete", "danger", () => {
    if (!window.confirm("Delete this send? Its link stops working.")) return;
    act(row, () => adminApi.deleteSend(s.token), `Deleted “${s.name}”.`);
  });
  row.append(
    h("td", {}, name),
    h("td", { text: s.kind }),
    h("td", { cls: "num", text: bytes(s.size) }),
    h("td", { text: ago(s.createdAt), title: dateTime(s.createdAt) }),
    h("td", { text: day(s.expiresAt) }),
    h("td", { text: fromOf(s), attrs: s.email ? { translate: "no" } : {} }),
    h("td", { cls: "num", text: count(s.opens) }),
    h("td", { cls: "num", text: count(s.downloads) }),
    h("td", { cls: "num", text: count(s.reports) }),
    h("td", {}, h("div", { cls: "adm-sends-actions" }, toggle, remove)),
  );
  return row;
}

export function sendsView(ctx: AdminContext): HTMLElement {
  const notice = h("p", { cls: "adm-muted", attrs: { role: "status" }, hidden: true });
  const pageError = h("p", { cls: "adm-error", attrs: { role: "alert" }, hidden: true });
  const box = h("div", { cls: "adm-sends" }, loadingView());

  let filter: AdminSendFilter = "all";
  let rows: AdminSendRow[] = [];
  let inFilter = 0;
  let totals: AdminSends["totals"] | null = null;
  let shown = false;

  /** The whole tab's body, from what is loaded. */
  const render = (): void => {
    if (!totals) return;
    const t = totals;
    const chips = h(
      "div",
      { cls: "adm-chips", attrs: { role: "group", "aria-label": "Show" } },
      ...FILTERS.map((f) => {
        const on = f.id === filter;
        const b = h("button", { cls: on ? "adm-chip on" : "adm-chip", text: f.label, attrs: { type: "button", "aria-pressed": String(on) } });
        b.addEventListener("click", () => {
          if (on) return;
          filter = f.id;
          rows = [];
          render();
          void load(0, PAGE);
        });
        return b;
      }),
    );

    let list: HTMLElement;
    if (rows.length === 0) {
      list = emptyView(FILTERS.find((f) => f.id === filter)?.empty ?? "");
    } else {
      list = h(
        "div",
        { cls: "adm-table-wrap" },
        h(
          "table",
          { cls: "adm-table compact adm-sends-table" },
          h(
            "thead",
            {},
            h(
              "tr",
              {},
              ...COLUMNS.map((c) => h("th", { text: c.label, cls: c.num ? "num" : "" })),
            ),
          ),
          h("tbody", {}, ...rows.map((s) => rowView(s, act))),
        ),
      );
    }

    const more =
      rows.length < inFilter
        ? h("button", { cls: "adm-btn adm-sends-more", text: "Show more", attrs: { type: "button" } })
        : null;
    more?.addEventListener("click", () => void load(rows.length, PAGE));

    box.replaceChildren(
      tiles(
        tile({ label: "Kept", value: count(t.kept) }),
        tile({ label: "Space used", value: bytes(t.bytes), note: `of ${bytes(t.cap)}` }),
        tile({ label: "Reported", value: count(t.reported) }),
        tile({ label: "Hidden", value: count(t.hidden) }),
      ),
      chips,
      list,
      ...(more ? [more] : []),
    );
  };

  /** Puts a page of the filtered list in: from the start (`from` 0) or after the rows shown. */
  const load = async (from: number, size: number): Promise<void> => {
    try {
      const page = await adminApi.sends(filter, size, from);
      if (ctx.signal.aborted) return;
      rows = from === 0 ? page.sends : [...rows, ...page.sends];
      inFilter = page.count;
      totals = page.totals;
      ctx.badge("sends", page.totals.reported);
      shown = true;
      pageError.hidden = true;
      render();
    } catch (err) {
      if (ctx.signal.aborted) return;
      if (shown) {
        pageError.textContent = errorMessage(err);
        pageError.hidden = false;
      } else {
        box.replaceChildren(errorView(err));
      }
    }
  };

  /** One move on a row: its buttons wait, then the list is loaded again (as long as the rows shown). */
  const act = async (row: HTMLElement, task: () => Promise<void>, done: string): Promise<void> => {
    pageError.hidden = true;
    notice.hidden = true;
    setBusy(row, true);
    try {
      await task();
    } catch (err) {
      if (ctx.signal.aborted) return;
      setBusy(row, false);
      pageError.textContent = errorMessage(err);
      pageError.hidden = false;
      return;
    }
    if (ctx.signal.aborted) return;
    notice.textContent = done;
    notice.hidden = false;
    await load(0, Math.max(PAGE, rows.length));
  };

  void load(0, PAGE);
  return section("Sends", "Files sent with Send a file. Three reports hide a send until someone here looks.", notice, pageError, box);
}
