// The team's reports page: the reports waiting, each with a link to its post and a Done button.
// Anyone who is not the team sees "Team only".

import { api } from "./api.ts";
import { el, msg, toast } from "./dom.ts";
import { isAdmin } from "./session.ts";
import { refreshTimes } from "./time.ts";
import type { ForumReport } from "./protocol.ts";

const DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

function emptyState(title: string): HTMLElement {
  return el("div", { class: "f-empty" }, el("p", { class: "f-empty-title" }, title));
}

function reportRow(r: ForumReport): HTMLElement {
  const row = el(
    "li",
    { class: "f-report" },
    el("a", { class: "f-report-topic", href: r.path }, r.topicTitle),
    el("p", { class: "f-report-reason" }, r.reason),
    el("p", { class: "f-report-excerpt" }, r.excerpt),
    el(
      "p",
      { class: "f-report-meta" },
      `Reported by ${r.reporter} · posted by ${r.author} · `,
      el("time", { datetime: r.createdAt, "data-rel": true }, DATE.format(new Date(r.createdAt))),
    ),
    el(
      "div",
      { class: "f-report-actions" },
      el("a", { class: "btn quiet", href: r.path }, "Open"),
      el("button", { class: "btn quiet", type: "button", "data-action": "resolve" }, "Done"),
    ),
  );
  row.dataset.id = String(r.id);
  return row;
}

function renderReports(root: HTMLElement, reports: ForumReport[]): void {
  if (reports.length === 0) {
    root.replaceChildren(emptyState("No reports"));
    return;
  }
  root.replaceChildren(el("ol", { class: "f-report-list" }, ...reports.map(reportRow)));
  refreshTimes(root);
}

export async function loadReports(root: HTMLElement): Promise<void> {
  if (!isAdmin()) {
    root.replaceChildren(emptyState("Team only"));
    return;
  }
  try {
    const { reports } = await api<{ reports: ForumReport[] }>("GET", "/api/forum/reports");
    renderReports(root, reports);
  } catch (e) {
    toast(msg(e), true);
  }
}

/** The team marks a report done: its row goes. */
export async function resolveReport(control: HTMLElement): Promise<void> {
  const row = control.closest<HTMLElement>(".f-report");
  const root = document.querySelector<HTMLElement>("[data-reports]");
  if (!row || !root) return;
  control.toggleAttribute("disabled", true);
  try {
    await api("POST", `/api/forum/reports/${Number(row.dataset.id)}/resolve`);
    row.remove();
    if (!root.querySelector(".f-report")) root.replaceChildren(emptyState("No reports"));
  } catch (e) {
    control.toggleAttribute("disabled", false);
    toast(msg(e), true);
  }
}
