// Serves the built editor (WEB_DIST): long cache for /assets, no cache for index.html and
// sw.js, the pages beside the editor (admin.html at /admin, the admin page, admin.ts; privacy.html
// at /privacy, sponsors.html at /sponsors), and index.html for any other page route (a single-page app).
//
// Each deploy replaces the build, but a page opened before it still runs the old one, and it
// fetches parts of it later (the 3D view, rendering, exporters) by their old hashed names. So
// every build's assets (not its source maps) are also copied to DATA_DIR/assets, which outlives
// deploys, and an asset missing from the build is served from there. One that no build has had
// for a week goes. A share or embed link's page gets its link preview and an embed its poster put
// in (page.ts).

import { copyFile, mkdir, readdir, readFile, rm, stat, utimes } from "node:fs/promises";
import { extname, join, resolve, sep } from "node:path";
import type { Hono } from "hono";
import { config } from "./config.ts";
import { hostOf } from "./http.ts";
import { landingHead } from "./seo.ts";
import { isLandingPath, LANDING_LANGUAGES, landingPageFor } from "./landingPages.ts";
import { injectPage, pageExtrasFor } from "./page.ts";
import { DAY, fileStream } from "./util.ts";

const ARCHIVE = join(config.dataDir, "assets");
/** the pages beside the editor, each at an address of its own without .html */
const PAGES: Readonly<Record<string, string>> = { "/admin": "admin.html", "/privacy": "privacy.html", "/sponsors": "sponsors.html", "/stage": "stage.html" };
const KEEP_MS = 7 * DAY;

/** Copies the build's assets into the archive, marking the ones it has as in use now. */
export async function archiveAssets(): Promise<void> {
  const from = join(config.webDist, "assets");
  const names = await readdir(from).catch(() => [] as string[]);
  if (names.length === 0) return;
  await mkdir(ARCHIVE, { recursive: true });
  const now = new Date();
  for (const name of names) {
    // a page never fetches a source map; only the browser's developer tools do
    if (name.endsWith(".map")) continue;
    const target = join(ARCHIVE, name);
    if ((await fileSize(target)) === null) {
      if ((await fileSize(join(from, name))) === null) continue;
      await copyFile(join(from, name), target);
    }
    await utimes(target, now, now);
  }
}

/** Deletes archived assets no build has had for KEEP_MS (housekeeping). */
export async function pruneAssets(): Promise<void> {
  const names = await readdir(ARCHIVE).catch(() => [] as string[]);
  const cutoff = Date.now() - KEEP_MS;
  for (const name of names) {
    const st = await stat(join(ARCHIVE, name)).catch(() => null);
    if (st && st.isFile() && st.mtimeMs < cutoff) await rm(join(ARCHIVE, name), { force: true });
  }
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".txt": "text/plain; charset=utf-8",
  ".glb": "model/gltf-binary",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".pdf": "application/pdf",
};

/** The size of a regular file, or null. */
async function fileSize(path: string): Promise<number | null> {
  const st = await stat(path).catch(() => null);
  return st && st.isFile() ? st.size : null;
}

export function registerStatic(app: Hono): void {
  app.get("*", async (c) => {
    const root = config.webDist;
    let pathname: string;
    try {
      pathname = decodeURIComponent(new URL(c.req.url).pathname);
    } catch {
      return c.text("Bad request", 400);
    }

    const wanted = resolve(root, `.${pathname}`);
    let target: string | null = wanted === root || wanted.startsWith(root + sep) ? wanted : null;
    let size = target ? await fileSize(target) : null;
    if (size === null && pathname.startsWith("/assets/")) {
      // an earlier build's asset, asked for by a page opened before the deploy
      const old = resolve(ARCHIVE, `.${pathname.slice("/assets".length)}`);
      if (old.startsWith(ARCHIVE + sep)) {
        size = await fileSize(old);
        if (size !== null) target = old;
      }
    }
    const pageAt = pathname.replace(/(.)\/$/, "$1");
    const page = Object.hasOwn(PAGES, pageAt) ? PAGES[pageAt] : undefined;
    if (page && pageAt !== pathname) return c.redirect(pageAt, 301);
    if (page) {
      target = join(root, page);
      size = await fileSize(target);
    }
    // With APP_URL, the site's root is the landing page; the editor is on the app's host (hostSplit answers its links)
    const appUrl = config.appUrl;
    let landingPage = false;
    // the landing page in another language (/de, landingPages.ts): /de/ goes to it
    const landingLang = appUrl !== null && isLandingPath(pathname) ? LANDING_LANGUAGES.find((l) => l.prefix === pathname) ?? null : null;
    if (appUrl !== null && pathname.endsWith("/") && isLandingPath(pathname)) return c.redirect(pathname.slice(0, -1), 301);
    if (appUrl !== null && hostOf(c.req.header("host")) !== config.appHost && (pathname === "/" || pathname === "/index.html" || landingLang)) {
      const landing = join(root, "landing.html");
      const landingSize = await fileSize(landing);
      if (landingSize !== null) {
        target = landing;
        size = landingSize;
        landingPage = true;
      }
    }
    if (size === null) {
      // A missing asset or file is a 404; any other path is a page of the editor. The 404 is never
      // cached: mid-deploy, a request reaching the old server misses the new build's assets, and a
      // CDN (Cloudflare keeps 404s for minutes) would go on serving that miss after the deploy.
      if (pathname.startsWith("/assets/") || extname(pathname)) {
        c.header("Cache-Control", "no-store");
        return c.text("Not found", 404);
      }
      target = join(root, "index.html");
      size = await fileSize(target);
    }
    if (size === null || target === null) {
      return c.text("The editor is not built on this server (web/dist is missing).", 404);
    }

    if (landingPage && appUrl !== null) {
      c.header("Content-Type", TYPES[".html"] ?? "text/html; charset=utf-8");
      c.header("X-Content-Type-Options", "nosniff");
      c.header("Cache-Control", "no-cache");
      c.header("Content-Security-Policy", "frame-ancestors 'self'");
      c.header("X-Frame-Options", "SAMEORIGIN");
      c.header("Referrer-Policy", "strict-origin-when-cross-origin");
      // the service worker keeps only the editor's own page as its offline copy (public/sw.js)
      c.header("X-Openvwx-Page", "landing");
      const source = await readFile(target, "utf8");
      const html = landingLang ? landingPageFor(source, landingLang, config.publicUrl, appUrl) : injectPage(source, landingHead(config.publicUrl, appUrl));
      c.header("Content-Length", String(Buffer.byteLength(html)));
      return c.body(html);
    }

    const isIndex = target === join(root, "index.html");
    const isAdmin = target === join(root, "admin.html");
    const rel = (target.startsWith(ARCHIVE + sep) ? `/assets${target.slice(ARCHIVE.length)}` : target.slice(root.length)).split(sep).join("/");
    c.header("Content-Type", TYPES[extname(target).toLowerCase()] ?? "application/octet-stream");
    c.header("Content-Length", String(size));
    c.header("X-Content-Type-Options", "nosniff");
    if (isIndex) {
      // only an embed (a view-only shared drawing) may be framed by other sites
      const embed = new URL(c.req.url).searchParams.has("embed");
      c.header("Content-Security-Policy", embed ? "frame-ancestors *" : "frame-ancestors 'self'");
      if (!embed) c.header("X-Frame-Options", "SAMEORIGIN");
      // share and invite tokens ride in the address: other sites (map tiles, links) see the origin only
      c.header("Referrer-Policy", "strict-origin-when-cross-origin");
    }
    if (isAdmin) {
      c.header("Content-Security-Policy", "frame-ancestors 'none'");
      c.header("X-Frame-Options", "DENY");
      c.header("Referrer-Policy", "same-origin");
      c.header("X-Robots-Tag", "noindex");
    }
    // the page that hands a browser's saved settings to the editor's new address (web/src/app/moved.ts) is
    // opened in a frame: an old service worker must not keep it as the editor's offline copy
    const isMoved = rel === "/moved.html";
    if (isMoved) c.header("X-Openvwx-Page", "moved");
    // the stage page's demo drawing is public and the editor (another origin) opens it by address (?url=)
    if (rel.startsWith("/stage/")) c.header("Access-Control-Allow-Origin", "*");
    // the privacy page and the sponsor wall are public (no noindex, unlike the admin page), but like it are never cached, so a deploy shows at once
    const isPage = isAdmin || target === join(root, "privacy.html") || target === join(root, "sponsors.html");
    if (isIndex || isPage || isMoved || rel.endsWith("/sw.js")) c.header("Cache-Control", "no-cache");
    else if (rel.startsWith("/assets/")) c.header("Cache-Control", "public, max-age=31536000, immutable");
    else c.header("Cache-Control", "public, max-age=3600");
    // a share or embed link's page carries its preview (Open Graph, oEmbed) and an embed its poster (page.ts)
    const extras = isIndex ? pageExtrasFor(new URL(c.req.url)) : null;
    if (extras) {
      const html = injectPage(await readFile(target, "utf8"), extras);
      c.header("Content-Length", String(Buffer.byteLength(html)));
      // the service worker keeps only the editor's own page as its offline copy (public/sw.js)
      if (!extras.shell) c.header("X-Openvwx-Page", "extras");
      return c.body(html);
    }
    return c.body(fileStream(target));
  });
}
