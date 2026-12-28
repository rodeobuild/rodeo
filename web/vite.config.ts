import { execSync } from "node:child_process";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { resolve, sep } from "node:path";
import { defineConfig, type Plugin } from "vite";
import { fillSiteChrome } from "./src/site/chrome.ts";
import { fixPointerIndexing } from "./src/features/render/wgslPointers.ts";

// Dev-only: GET /__sample.vwx serves ../samples/sample.vwx when present,
// and GET /__samples/<path> any other file under ../samples (the multi-version
// demo files). Samples are real drawings, so they are never copied into the build.
function devSample(): Plugin {
  const dir = resolve(import.meta.dirname, "../samples");
  const file = resolve(dir, "sample.vwx");
  return {
    name: "openvwx-dev-sample",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__sample.vwx", (_req, res) => {
        if (!existsSync(file)) {
          res.statusCode = 404;
          res.end("no sample");
          return;
        }
        res.setHeader("Content-Type", "application/octet-stream");
        res.end(readFileSync(file));
      });
      server.middlewares.use("/__samples/", (req, res) => {
        const target = resolve(dir, decodeURIComponent((req.url ?? "").split("?")[0].replace(/^\/+/, "")));
        if (!target.startsWith(dir + sep) || !existsSync(target) || !statSync(target).isFile()) {
          res.statusCode = 404;
          res.end("no such sample");
          return;
        }
        res.setHeader("Content-Type", "application/octet-stream");
        res.setHeader("Content-Length", String(statSync(target).size));
        createReadStream(target).pipe(res);
      });
    },
  };
}

// Dev-only: /admin is the admin page (admin.html), /privacy the privacy page (privacy.html), /sponsors the
// sponsor wall (sponsors.html) and /stage the stage page (stage.html), as the server serves them in production (server/src/static.ts PAGES).
function devPages(): Plugin {
  return {
    name: "openvwx-dev-pages",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const page = /^\/(admin|privacy|sponsors|stage)(?=$|\?)/.exec(req.url ?? "");
        if (page && req.url) req.url = `/${page[1]}.html${req.url.slice(page[0].length)}`;
        next();
      });
    },
  };
}

// Dev-only: /gallery and /gallery/<id>/<slug> are the gallery page (gallery.html), as the server serves them.
function devGallery(): Plugin {
  return {
    name: "openvwx-dev-gallery",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const url = req.url ?? "";
        const path = url.split("?")[0];
        if (path === "/gallery" || path.startsWith("/gallery/")) req.url = `/gallery.html${url.slice(path.length)}`;
        next();
      });
    },
  };
}

// Dev-only: the converter (convert.html) at /convert and /convert/<from>-to-<to>, and the file viewers
// at /viewer and /viewer/<id>, as the server serves them in production (server/src/convert.ts, which
// also writes each page's title, text and links).
function devConvert(): Plugin {
  return {
    name: "openvwx-dev-convert",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const m = /^\/(?:convert(?:\/[a-z0-9]+-to-[a-z0-9]+)?|viewer(?:\/[a-z0-9]+)?)\/?(\?.*)?$/i.exec(req.url ?? "");
        if (m) req.url = `/convert.html${m[1] ?? ""}`;
        next();
      });
    },
  };
}

// Dev-only: the user guide (guide.html) at /guide and /guide/<page>, as the server serves it in production
// (server/src/guide.ts, which also fills in each page's text; the dev server has no guide text to fill).
function devGuide(): Plugin {
  return {
    name: "openvwx-dev-guide",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const m = /^\/guide(?:\/[a-z0-9-]+)?\/?(\?.*)?$/i.exec(req.url ?? "");
        if (m) req.url = `/guide.html${m[1] ?? ""}`;
        next();
      });
    },
  };
}

// Dev-only: the tutorials (learn.html) at /learn and /learn/<tutorial>, as the server serves them in production
// (server/src/learn.ts, which also fills in each page; the dev server has no tutorials to fill).
function devLearn(): Plugin {
  return {
    name: "openvwx-dev-learn",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const m = /^\/learn(?:\/[a-z0-9-]+)?\/?(\?.*)?$/i.exec(req.url ?? "");
        if (m) req.url = `/learn.html${m[1] ?? ""}`;
        next();
      });
    },
  };
}

// Dev-only: the blog (blog.html) at /blog and /blog/<article>, as the server serves it in production
// (server/src/blog.ts, which fills in each article; the dev server has no articles to fill).
function devBlog(): Plugin {
  return {
    name: "openvwx-dev-blog",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const m = /^\/blog(?:\/[a-z0-9-]+)?\/?(\?.*)?$/i.exec(req.url ?? "");
        if (m) req.url = `/blog.html${m[1] ?? ""}`;
        next();
      });
    },
  };
}

// The Rodeo server that /api goes to in development. With RODEO_SERVER set, the site's pages (the
// forum, the guide, the tutorials, the gallery, the converter and the viewers) are passed on to it
// too: it is started with WEB_DEV_URL set to this dev server's address, fetches each page's template
// from here and fills it in (server/src/template.ts), so the pages are the real ones and their styles
// and scripts still reload as they are edited. Without it, the plug-ins above serve the bare
// templates, and the forum (which is nothing without the server) still goes to the default address.
const serverPages = process.env.RODEO_SERVER !== undefined;
const serverUrl = process.env.RODEO_SERVER ?? "http://localhost:8080";
const SERVER_PAGES = serverPages ? "^/(?:forum|guide|learn|blog|gallery|convert|viewer|send)(?:/|\\?|$)" : "^/(?:forum|send)(?:/|\\?|$)";

// The site's shared header, footer links and theme script (src/site/chrome.ts) are put into each
// page's HTML where it has their markers, in development and in the build alike.
function siteChrome(): Plugin {
  return { name: "rodeo-site-chrome", transformIndexHtml: { order: "pre", handler: (html) => fillSiteChrome(html) } };
}

// The desktop app's version (desktop/package.json), for the landing page's download links. A build
// made without that file beside it (web/ copied somewhere on its own) gets "", and the links then
// go to the releases page (src/landing/links.ts).
function readDesktopVersion(): string {
  try {
    return (JSON.parse(readFileSync(resolve(import.meta.dirname, "../desktop/package.json"), "utf8")) as { version?: string }).version ?? "";
  } catch {
    return "";
  }
}
const desktopVersion = readDesktopVersion();

// The build's name for Help > About Rodeo: the web package's version and, where git is there, the commit. A build
// made without git beside it gets the version alone.
function readBuild(): string {
  let version = "";
  try {
    version = (JSON.parse(readFileSync(resolve(import.meta.dirname, "package.json"), "utf8")) as { version?: string }).version ?? "";
  } catch {
    // no package.json beside: no version
  }
  let commit = "";
  try {
    commit = execSync("git rev-parse --short=8 HEAD", { cwd: import.meta.dirname, stdio: ["ignore", "pipe", "ignore"], encoding: "utf8" }).trim();
  } catch {
    // no git here: the version alone
  }
  return [version && `version ${version}`, commit && `(${commit})`].filter(Boolean).join(" ");
}
const buildName = readBuild();

// three-gpu-pathtracer's wavefront kernels, and three-mesh-bvh's functions they call, index WGSL pointers straight
// (p[i]), which Edge 113 and other Chromium before 123 refuse to compile: the path tracer then draws black. Their
// modules are rewritten to (*p)[i] (wgslPointers.ts).
// RODEO_KEEP_WGSL_POINTERS=1 builds them as the library ships them, to compare pictures.
function wgslPointers(): Plugin {
  return {
    name: "rodeo-wgsl-pointers",
    enforce: "pre",
    transform(code, id) {
      if (process.env.RODEO_KEEP_WGSL_POINTERS) return null;
      if (!/[\\/](three-gpu-pathtracer|three-gpu-pathtracer-webgl|three-mesh-bvh)[\\/]src[\\/].*\.js$/.test(id)) return null;
      const fixed = fixPointerIndexing(code);
      return fixed === code ? null : { code: fixed, map: null };
    },
  };
}

// Relative base so the build also works from file:// inside Electron/Tauri.
export default defineConfig({
  base: "./",
  define: { __RODEO_DESKTOP_VERSION__: JSON.stringify(desktopVersion), __RODEO_BUILD__: JSON.stringify(buildName) },
  plugins: [siteChrome(), wgslPointers(), devSample(), devPages(), ...(serverPages ? [] : [devGallery(), devConvert(), devGuide(), devLearn(), devBlog()])],
  // the format packages (packages/<name>) by their npm names, from their sources, as tsconfig.json's paths map them
  resolve: {
    alias: [
      // openskp built from its newest source, ahead of its releases (scripts/openskp-vendor.sh)
      { find: /^openskp$/, replacement: resolve(import.meta.dirname, "vendor/openskp/index.js") },
      // "@rodeo.build/<name>/info", and the deep imports of a package that opens its modules (@rodeo.build/vwx/types)
      { find: /^@rodeo\.build\/([\w-]+)\/([\w/-]+)$/, replacement: `${resolve(import.meta.dirname, "packages")}/$1/src/$2.ts` },
      { find: /^@rodeo\.build\/([\w-]+)$/, replacement: `${resolve(import.meta.dirname, "packages")}/$1/src/index.ts` },
    ],
  },
  // /api (and the collaboration socket) go to the openvwx server in development (docs/PLATFORM.md)
  server: { port: 5173, strictPort: true, proxy: { "/api": { target: serverUrl, ws: true }, [SERVER_PAGES]: { target: serverUrl }, "/sitemap-forum.xml": { target: serverUrl } } },
  // Every worker is a module worker, built in pieces as the pages are: as Vite's default (one file each) the converter's
  // worker was 8.1 MB and the model reading worker 5.1 MB, every format's reader in them, all fetched to read one file.
  worker: { format: "es" },
  build: {
    target: "es2022",
    sourcemap: true,
    // render-worker.html is the cloud render worker's page (cloudrender/worker.py), beside the
    // editor; admin.html is the admin page, served at /admin, and privacy.html at /privacy; gallery.html is the public gallery,
    // served at /gallery; convert.html is the converter, served at /convert; guide.html is the user guide, served at /guide;
    // landing.html is the site's front page, served at / on the site's own address once the editor has its own (APP_URL);
    // learn.html is the tutorials, served at /learn; forum.html is the forum's template, filled in and served at /forum
    rollupOptions: {
      input: {
        main: resolve(import.meta.dirname, "index.html"),
        renderWorker: resolve(import.meta.dirname, "render-worker.html"),
        admin: resolve(import.meta.dirname, "admin.html"),
        privacy: resolve(import.meta.dirname, "privacy.html"),
        sponsors: resolve(import.meta.dirname, "sponsors.html"),
        stage: resolve(import.meta.dirname, "stage.html"),
        gallery: resolve(import.meta.dirname, "gallery.html"),
        convert: resolve(import.meta.dirname, "convert.html"),
        guide: resolve(import.meta.dirname, "guide.html"),
        learn: resolve(import.meta.dirname, "learn.html"),
        blog: resolve(import.meta.dirname, "blog.html"),
        landing: resolve(import.meta.dirname, "landing.html"),
        forum: resolve(import.meta.dirname, "forum.html"),
        send: resolve(import.meta.dirname, "send.html"),
        // the chat viewer's page, served to chat hosts as a ui:// resource (server/src/mcp/apps.ts)
        mcpViewer: resolve(import.meta.dirname, "mcp-viewer.html"),
      },
    },
  },
});
