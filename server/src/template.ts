// The site's page templates (web/dist/<name>.html: the guide's, the tutorials', the gallery's, the
// converter's, the forum's), which the server fills in for each page it sends. A template is read
// once and kept. Its links to the editor are written for rodeo.build's (web/src/site/chrome.ts); they
// are pointed at this server's editor here.
//
// In development the templates come from the Vite dev server instead (WEB_DEV_URL, such as
// http://localhost:5173), which serves each one with its styles and scripts as source files that
// reload as they are edited. The site is then opened at that address, and Vite passes the pages on
// to this server (web/vite.config.ts, with RODEO_SERVER set).

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { config } from "./config.ts";
import { env } from "./env.ts";
import { escapeHtml } from "./markdown.ts";

/** the Vite dev server's address, or null: the templates are the build's */
export const devUrl: string | null = env("WEB_DEV_URL")?.replace(/\/+$/, "") ?? null;

const kept = new Map<string, string>();

/** The editor's address as the shared header writes it (web/src/site/chrome.ts APP_HREF). */
const APP_HREF = 'href="https://app.rodeo.build/"';

function withAppLinks(html: string): string {
  return html.replaceAll(APP_HREF, `href="${escapeHtml(`${config.appUrl ?? config.publicUrl}/`)}"`);
}

/** The template `name` ("guide.html"), or null when the build lacks it (it is asked for again next time). */
export async function loadTemplate(name: string): Promise<string | null> {
  if (devUrl !== null) {
    try {
      const res = await fetch(`${devUrl}/${name}`);
      return res.ok ? withAppLinks(await res.text()) : null;
    } catch {
      return null;
    }
  }
  const have = kept.get(name);
  if (have !== undefined) return have;
  const html = await readFile(join(config.webDist, name), "utf8").catch(() => null);
  if (html === null) return null;
  const ready = withAppLinks(html);
  kept.set(name, ready);
  return ready;
}
