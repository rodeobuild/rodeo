// The send pages on the site: /send (the drop box, and the sender's own sends, which the page's
// script fills) and /send/<token> (the link page: the picture, the name and size, Open, Download, and
// the Work Like looks to open it as). Both are written here into web/send.html's template, as the
// forum's are, with the build's own script; the link page is noindex and its address is not in the
// sitemap. A gone link, or a send page while sending is off, says so in one line.

import { randomBytes } from "node:crypto";
import type { Context, Hono } from "hono";
import { SEND_LOOKS, SEND_TOKEN } from "../../web/src/send/rules.ts";
import { currentUser, isAdmin } from "./auth.ts";
import { config } from "./config.ts";
import { get } from "./db.ts";
import { fillBlock } from "./guide.ts";
import { escapeHtml as esc } from "./markdown.ts";
import { devUrl, loadTemplate } from "./template.ts";
import { formatBytes, nowIso } from "./util.ts";

const SITE_NAME = "Rodeo";

const DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

interface Page {
  readonly title: string;
  readonly description: string;
  readonly path: string;
  readonly main: string;
  readonly noindex?: boolean;
  readonly status?: 200 | 404;
}

interface SendRow {
  token: string;
  name: string;
  size: number;
  created_at: string;
  expires_at: string;
  password_hash: string | null;
  brand_name: string | null;
  logo_blob: string | null;
  poster_blob: string | null;
  hidden: number;
}

/** The send's row when the link is live, else null (gone, hidden, expired or never there). An admin still sees a hidden one, to look at what was reported. */
function liveRow(token: string, admin: boolean): SendRow | null {
  if (!SEND_TOKEN.test(token)) return null;
  const row = get<SendRow>("SELECT token, name, size, created_at, expires_at, password_hash, brand_name, logo_blob, poster_blob, hidden FROM sends WHERE token = ?", token);
  if (!row || (row.hidden === 1 && !admin) || row.expires_at <= nowIso()) return null;
  return row;
}

/** A date as the pages write it: "3 Dec 2026". */
function dateOf(iso: string): string {
  return DATE.format(new Date(iso));
}

// ---- the markup ---------------------------------------------------------------------------------

/** The drop page: one box, one line, and the places the script fills (the send, the sent list). */
function dropMain(): string {
  return (
    `<div class="s-page" data-page="drop">` +
    `<h1 class="s-sr">Send a file</h1>` +
    `<label class="s-drop" data-drop>` +
    `<input class="s-pick" type="file" data-pick aria-label="Send a file" />` +
    `<span class="s-drop-text">Drop a file to send.</span>` +
    `</label>` +
    `<p class="s-line">They open it in their browser. No account.</p>` +
    `<section class="s-now" data-now hidden aria-live="polite"></section>` +
    `<section class="s-sent" data-sent hidden><h2 class="s-sent-title">Sent</h2><ol class="s-sent-list" data-sent-list></ol></section>` +
    `</div>`
  );
}

/** A send that is closed: one line, and the way back. */
function closedMain(): string {
  return `<div class="s-page" data-page="message"><h1 class="s-title">Sending files is closed for now.</h1><p><a href="/">Back to Rodeo</a></p></div>`;
}

/** A link that has gone, for any reason: one line and the way to send a file. */
function goneMain(): string {
  return `<div class="s-page" data-page="gone"><h1 class="s-title">This link has gone.</h1><p><a class="btn primary" href="/send">Send a file</a></p></div>`;
}

/** The link page of a live send. */
function linkMain(row: SendRow): string {
  const token = row.token;
  const picture = row.poster_blob ? `<img class="s-poster" src="/api/send/${esc(token)}/poster" alt="" width="480" height="320" />` : "";
  const brand = row.brand_name !== null || row.logo_blob !== null
    ? `<p class="s-brand">${row.logo_blob !== null ? `<img class="s-brand-logo" src="/api/send/${esc(token)}/logo" alt="" />` : ""}${row.brand_name !== null ? `<span>${esc(row.brand_name)}</span>` : ""}</p>`
    : "";
  const password = row.password_hash !== null
    ? `<form class="s-password" data-password><label class="s-field-label" for="s-pw">Password</label><input id="s-pw" class="s-input" type="password" name="password" autocomplete="off" required /></form>`
    : "";
  const looks = SEND_LOOKS.map((l) => `<a class="s-chip" href="/?send=${esc(token)}&amp;look=${esc(l.id)}">${esc(l.name)}</a>`).join("");
  return (
    `<div class="s-page" data-page="link" data-token="${esc(token)}">` +
    `<div class="s-link">` +
    picture +
    `<div class="s-link-text">` +
    brand +
    `<h1 class="s-name" translate="no">${esc(row.name)}</h1>` +
    `<p class="s-facts">${esc(formatBytes(row.size))} · Sent ${esc(dateOf(row.created_at))} · gone ${esc(dateOf(row.expires_at))}</p>` +
    password +
    `<div class="s-actions">` +
    `<a class="btn primary" href="/?send=${esc(token)}">Open</a>` +
    `<button type="button" class="btn" data-download>Download</button>` +
    `</div>` +
    `<section class="s-looks" aria-label="Open as"><h2 class="s-looks-title">Open as</h2><div class="s-chips">${looks}</div></section>` +
    `<p class="s-note" data-note aria-live="polite"></p>` +
    `<p class="s-report-line"><button type="button" class="s-report" data-report>Report</button></p>` +
    `</div>` +
    `</div>` +
    `</div>`
  );
}

// ---- the template -------------------------------------------------------------------------------

function headBlock(page: Page): string {
  const url = `${config.publicUrl}${page.path}`;
  const lines = [`<title>${esc(page.title)} | ${SITE_NAME}</title>`];
  if (page.description) lines.push(`<meta name="description" content="${esc(page.description)}" />`);
  if (page.noindex) lines.push(`<meta name="robots" content="noindex" />`);
  else lines.push(`<link rel="canonical" href="${esc(url)}" />`);
  lines.push(`<meta property="og:site_name" content="${SITE_NAME}" />`, `<meta property="og:title" content="${esc(page.title)}" />`, `<meta property="og:url" content="${esc(url)}" />`);
  return lines.join("\n    ");
}

/** Fills the template with the page and sends it. The page's own pieces are the build's; nothing a sender wrote runs as script. */
async function send(c: Context, page: Page): Promise<Response> {
  const html = await loadTemplate("send.html");
  if (html === null) {
    c.header("Cache-Control", "no-store");
    return c.text("The send page is not built on this server (web/dist/send.html is missing).", 404);
  }
  let frame = html;
  let policy = "frame-ancestors 'self'";
  if (devUrl === null) {
    // the same rule as the forum's pages: only the build's own scripts run, whatever a name holds
    const nonce = randomBytes(16).toString("base64");
    frame = frame.replace(/<script(?=[\s>])(?![^>]*\bsrc=)/g, `<script nonce="${nonce}"`);
    policy = `default-src 'self'; script-src 'self' 'nonce-${nonce}'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'`;
  }
  const out = fillBlock(fillBlock(frame, "send:head", headBlock(page)), "send:main", page.main);
  c.header("Content-Type", "text/html; charset=utf-8");
  c.header("Cache-Control", "no-cache");
  c.header("X-Frame-Options", "SAMEORIGIN");
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "strict-origin-when-cross-origin");
  c.header("X-Openvwx-Page", "send");
  c.header("Content-Security-Policy", policy);
  c.status(page.status ?? 200);
  return c.body(out);
}

export function registerSendPages(app: Hono): void {
  app.get("/send", (c) => {
    if (!config.send.on) return send(c, { title: "Send a file", description: "", path: "/send", main: closedMain() });
    return send(c, {
      title: "Send a file",
      description: "Send a drawing or a model as a link. Whoever opens it gets it in their browser, with no account.",
      path: "/send",
      main: dropMain(),
    });
  });

  app.get("/send/:token", (c) => {
    const token = c.req.param("token");
    if (!config.send.on) return send(c, { title: "Send a file", description: "", path: `/send/${token}`, noindex: true, main: closedMain() });
    const user = currentUser(c);
    const row = liveRow(token, user !== null && isAdmin(user));
    if (!row) return send(c, { title: "This link has gone", description: "", path: `/send/${token}`, noindex: true, status: 404, main: goneMain() });
    return send(c, { title: row.name, description: "", path: `/send/${row.token}`, noindex: true, main: linkMain(row) });
  });
}
