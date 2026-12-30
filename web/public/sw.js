// openvwx service worker: the editor opens offline once it has been loaded.
// Registered by src/features/touch/install.ts (production builds only) as
// sw.js?v=<build>, so each build installs a new worker and the page can say so.
//
// - the app shell ("./" and "./index.html") is precached at install
// - /assets/* (hashed by the build, so never stale) is cache-first, filled as used
// - page navigations are network-first; the cached index.html is the offline fallback
//   (not for the admin page, /admin, the privacy page, /privacy, the sponsor wall, /sponsors, the gallery, /gallery, the converter, /convert and /viewer,
//   the user guide, /guide, the tutorials, /learn, the forum, /forum, or the page a sign-in window ends on, /signed-in.html,
//   which are left to the network; nor is a share or embed link's own page kept as the shell)
// - /api/* is never cached
// Cache names carry the build; the old ones go when the new worker activates.

const BUILD = new URL(self.location.href).searchParams.get("v") || "dev";
const SHELL_CACHE = `openvwx-shell-${BUILD}`;
const ASSET_CACHE = `openvwx-assets-${BUILD}`;
const SCOPE = new URL("./", self.registration.scope).href;
const INDEX = new URL("./index.html", self.registration.scope).href;
const ASSETS = new URL("./assets/", self.registration.scope).pathname;
const API = new URL("./api/", self.registration.scope).pathname;
const ADMIN = new URL("./admin", self.registration.scope).pathname;
const PRIVACY = new URL("./privacy", self.registration.scope).pathname;
const SPONSORS = new URL("./sponsors", self.registration.scope).pathname;
const GALLERY = new URL("./gallery", self.registration.scope).pathname;
const CONVERT = new URL("./convert", self.registration.scope).pathname;
const VIEWER = new URL("./viewer", self.registration.scope).pathname;
const GUIDE = new URL("./guide", self.registration.scope).pathname;
const LEARN = new URL("./learn", self.registration.scope).pathname;
const BLOG = new URL("./blog", self.registration.scope).pathname;
const FORUM = new URL("./forum", self.registration.scope).pathname;
const SEND = new URL("./send", self.registration.scope).pathname;
const SIGNED_IN = new URL("./signed-in.html", self.registration.scope).pathname;
const OAUTH = new URL("./oauth/", self.registration.scope).pathname;
const WELL_KNOWN = new URL("./.well-known/", self.registration.scope).pathname;

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll([SCOPE, INDEX]))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k.startsWith("openvwx-") && k !== SHELL_CACHE && k !== ASSET_CACHE).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith(API)) return; // never cached: the default network fetch
  if (url.pathname === ADMIN || url.pathname === `${ADMIN}.html`) return; // nor the admin page
  if (url.pathname === PRIVACY || url.pathname === `${PRIVACY}.html`) return; // nor the privacy page
  if (url.pathname === SPONSORS || url.pathname === `${SPONSORS}.html`) return; // nor the sponsor wall
  // nor the gallery's pages: they are not the editor, and must not take the shell's place
  if (url.pathname === GALLERY || url.pathname.startsWith(`${GALLERY}/`) || url.pathname === `${GALLERY}.html`) return;
  // nor the converter's pages, which the server writes per conversion; caching one as the shell would open it offline in place of the editor
  if (url.pathname === CONVERT || url.pathname === `${CONVERT}.html` || url.pathname.startsWith(`${CONVERT}/`)) return;
  if (url.pathname === VIEWER || url.pathname.startsWith(`${VIEWER}/`)) return;
  // nor the user guide's pages, also written by the server
  if (url.pathname === GUIDE || url.pathname === `${GUIDE}.html` || url.pathname.startsWith(`${GUIDE}/`)) return;
  // nor the tutorials' pages and pictures, also written by the server
  if (url.pathname === LEARN || url.pathname === `${LEARN}.html` || url.pathname.startsWith(`${LEARN}/`)) return;
  // nor the blog's pages, feed and figures, also written by the server
  if (url.pathname === BLOG || url.pathname === `${BLOG}.html` || url.pathname.startsWith(`${BLOG}/`)) return;
  // nor the forum's pages and pictures, also written by the server
  if (url.pathname === FORUM || url.pathname === `${FORUM}.html` || url.pathname.startsWith(`${FORUM}/`)) return;
  // nor the send pages (a link page is written per send, and the drop page is the server's too)
  if (url.pathname === SEND || url.pathname.startsWith(`${SEND}/`)) return;
  // nor the page a provider's sign-in window ends on (src/features/account/signin.ts): kept as the shell, it would open offline in place of the editor
  if (url.pathname === SIGNED_IN) return;
  // nor the OAuth sign-in pages and metadata: server-written, never the editor's shell
  if (url.pathname.startsWith(OAUTH) || url.pathname.startsWith(WELL_KNOWN)) return;
  if (req.mode === "navigate") {
    event.respondWith(networkFirstPage(event));
  } else if (url.pathname.startsWith(ASSETS)) {
    event.respondWith(cacheFirst(event));
  }
});

async function networkFirstPage(event) {
  const req = event.request;
  const cache = await caches.open(SHELL_CACHE);
  try {
    const res = await fetch(req);
    // a link's page (its preview tags, an embed's poster) is that link's, not the app shell to keep
    if (res.ok && !res.headers.has("X-Openvwx-Page")) event.waitUntil(cache.put(INDEX, res.clone()).catch(() => undefined));
    return res;
  } catch (err) {
    const cached = (await cache.match(INDEX)) || (await cache.match(req));
    if (cached) return cached;
    throw err;
  }
}

async function cacheFirst(event) {
  const req = event.request;
  const cache = await caches.open(ASSET_CACHE);
  const hit = await cache.match(req);
  if (hit) {
    event.waitUntil(readToEnd(hit.clone()));
    return hit;
  }
  const res = await fetchAsset(req);
  // a copy cut off on its way isn't kept here, but the browser may have kept it: ask for a whole one for next time
  if (res.ok && res.type === "basic") event.waitUntil(cache.put(req, res.clone()).catch(() => refill(cache, req)));
  else event.waitUntil(readToEnd(res.clone()));
  return res;
}

// Safari takes a request as answered once its headers are, and stops this worker for a newer build's with the file still
// on its way through: the import fails, and that page can't load the file again. Waiting for the end of each file keeps
// the worker until the page has it (scripts/sw-check).
async function readToEnd(res) {
  try {
    await res.body?.pipeTo(new WritableStream());
  } catch {
    // cut off, or the page went away: nothing to wait for
  }
}

async function refill(cache, req) {
  try {
    const again = await fetch(req.url, { cache: "reload" });
    if (again.ok) await cache.put(req, again);
  } catch {
    // offline: the next visit asks again
  }
}

/** A file of the build; when the browser's own copy won't load (it keeps each for a year), a new one from the server. */
async function fetchAsset(req) {
  try {
    return await fetch(req);
  } catch {
    return fetch(req.url, { cache: "reload" });
  }
}
