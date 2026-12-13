// Checks the chat viewer over the MCP endpoint's real HTTP: show_viewer is listed with its _meta
// pointing at the viewer and with explicit hints; resources/list and resources/read give the viewer
// page with its MIME type, its built files at this server's address and a CSP naming only that
// address; an unknown resource is refused; show_viewer accepts this server's send, share and gallery
// links and refuses any other link; /assets answers cross-origin for the sandboxed frame.
// Prints an ok line per check; exits 1 on any failure.
//
// Run: cd server && node src/mcp/apps.check.ts

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { once } from "node:events";
import { serve } from "@hono/node-server";
import { Hono } from "hono";

// the data folder, the public address and the build folder must be chosen before config.ts reads the environment
const dir = mkdtempSync(join(tmpdir(), "mcp-apps-"));
const webDist = join(dir, "dist");
mkdirSync(webDist);
writeFileSync(
  join(webDist, "mcp-viewer.html"),
  // the shape Vite writes: relative addresses, and a preload of a shared chunk; one root-relative address too
  '<!doctype html><html><head><meta charset="utf-8"><script type="module" crossorigin src="./assets/mcp-viewer-abc123.js"></script><link rel="modulepreload" crossorigin href="./assets/shared-def456.js"><link rel="stylesheet" href="/assets/mcp-viewer-abc123.css"></head><body><div id="app"></div></body></html>',
);
process.env.DATA_DIR = dir;
process.env.PUBLIC_URL = "https://rodeo.test";
process.env.WEB_DIST = webDist;

const { config } = await import("../config.ts");
const { database, openDatabase, run } = await import("../db.ts");
const { nowIso } = await import("../util.ts");
const store = await import("./store.ts");
const { attachMcp, registerMcp } = await import("./index.ts");
const { OAUTH_SCHEMA } = await import("../oauth/shared.ts");
const { VIEWER_MIME, VIEWER_URI } = await import("./apps.ts");
const { REFUSED_LINK } = await import("../../../web/src/mcpviewer/links.ts");

const MODERN = "2026-07-28";
const SEND_TOKEN = "AbCdEf0123456789_-xyzQ";
const SHARE_TOKEN = "ShareToken0123456789ab";
const GALLERY_ID = "abcdefghij23";

let failures = 0;
let port = 0;
let secret = "";
let nextId = 1;

function expect(label: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${detail ? ` (${detail})` : ""}`);
  if (!ok) failures++;
}

/** A JSON-RPC reply, read loosely. */
interface Reply {
  readonly result?: Record<string, any>;
  readonly error?: { readonly code: number; readonly message: string };
}

/** A modern request to /mcp: its _meta and the headers a modern client sends. */
async function call(method: string, params: Record<string, unknown> = {}): Promise<{ status: number; reply: Reply; headers: Headers }> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json",
    authorization: `Bearer ${secret}`,
    "mcp-protocol-version": MODERN,
    "mcp-method": method,
  };
  if (method === "tools/call") headers["mcp-name"] = String(params.name);
  const body = {
    jsonrpc: "2.0",
    id: nextId++,
    method,
    params: {
      ...params,
      _meta: {
        "io.modelcontextprotocol/protocolVersion": MODERN,
        "io.modelcontextprotocol/clientCapabilities": {},
        "io.modelcontextprotocol/clientInfo": { name: "check-apps", version: "1" },
      },
    },
  };
  const res = await fetch(`http://127.0.0.1:${port}/mcp`, { method: "POST", headers, body: JSON.stringify(body) });
  return { status: res.status, reply: (await res.json()) as Reply, headers: res.headers };
}

/** The text of a tool result. */
function textOf(reply: Reply): string {
  return String(reply.result?.content?.[0]?.text ?? "");
}

let server: Server | null = null;

try {
  openDatabase();
  database().exec(store.MCP_SCHEMA);
  database().exec(OAUTH_SCHEMA);
  run("INSERT INTO users (id, email, name, avatar_url, created_at, plan) VALUES (?, ?, ?, ?, ?, 'free')", "u1", "alice@example.com", "Alice", null, nowIso());
  secret = store.createToken("u1", "Check").secret;

  const app = new Hono();
  registerMcp(app);
  // a stand-in for the static files, so the asset header can be seen on a real answer
  app.get("/assets/*", (c) => c.text("asset"));
  server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 }) as Server;
  await once(server, "listening");
  port = (server.address() as AddressInfo).port;
  attachMcp(server, { userFromRequest: () => null });

  // tools/list: show_viewer is there, with its _meta and explicit hints
  const listed = await call("tools/list");
  const tools: any[] = listed.reply.result?.tools ?? [];
  const viewer = tools.find((t) => t.name === "show_viewer");
  expect("tools/list lists show_viewer", viewer !== undefined);
  expect("show_viewer's _meta.ui.resourceUri is the viewer", viewer?._meta?.ui?.resourceUri === VIEWER_URI);
  expect("show_viewer has the openai/outputTemplate alias too", viewer?._meta?.["openai/outputTemplate"] === VIEWER_URI);
  expect(
    "show_viewer's hints are explicit and read-only",
    viewer?.annotations?.readOnlyHint === true && viewer?.annotations?.destructiveHint === false && viewer?.annotations?.openWorldHint === false,
  );
  expect("show_viewer has a title", viewer?.title === "Show a CAD file");
  expect("the tools listed here have names of 64 characters or fewer", tools.every((t) => String(t.name).length <= 64));

  // resources/list and resources/read
  const listing = await call("resources/list");
  const resources: any[] = listing.reply.result?.resources ?? [];
  expect("resources/list names the viewer page", resources.some((r) => r.uri === VIEWER_URI && r.mimeType === VIEWER_MIME));
  expect("resources/list answers complete for a modern client", listing.reply.result?.resultType === "complete");

  const read = await call("resources/read", { uri: VIEWER_URI });
  const content = read.reply.result?.contents?.[0];
  expect("resources/read gives the viewer with the MCP Apps MIME type", content?.mimeType === "text/html;profile=mcp-app" && content?.uri === VIEWER_URI);
  const html: string = content?.text ?? "";
  expect(
    "the viewer's built files are named at this server's address (relative and root-relative forms)",
    html.includes('src="https://rodeo.test/assets/mcp-viewer-abc123.js"') &&
      html.includes('href="https://rodeo.test/assets/shared-def456.js"') &&
      html.includes('href="https://rodeo.test/assets/mcp-viewer-abc123.css"'),
  );
  expect("no built file is named by a relative address", !/(src|href)="(\.\/|\/)assets\//.test(html));
  expect("the viewer's page carries the site's origin for its own link check", html.includes('<meta name="rodeo-origin" content="https://rodeo.test">'));
  const csp = content?._meta?.ui?.csp;
  expect(
    "_meta.ui.csp names only this server's origin",
    JSON.stringify(csp?.connectDomains) === '["https://rodeo.test"]' && JSON.stringify(csp?.resourceDomains) === '["https://rodeo.test"]',
    JSON.stringify(csp),
  );
  expect("the resource says it prefers a border (the host's frame)", content?._meta?.ui?.prefersBorder === true);

  const unknown = await call("resources/read", { uri: "ui://rodeo/other.html" });
  expect("an unknown ui:// resource is refused with -32002", unknown.reply.error?.code === -32002);

  // show_viewer's link: this server's own links are accepted, anything else is refused
  const open = (args: Record<string, unknown>) => call("tools/call", { name: "show_viewer", arguments: args });
  const none = await open({});
  expect("show_viewer with no link opens the viewer for a drop", none.reply.result?.isError === false && textOf(none.reply).includes("drop"));
  const send = await open({ link: `https://rodeo.test/send/${SEND_TOKEN}` });
  expect("a send link on this server is accepted", send.reply.result?.isError === false);
  const share = await open({ link: `https://rodeo.test/?share=${SHARE_TOKEN}` });
  expect("a share link on this server is accepted", share.reply.result?.isError === false);
  const embed = await open({ link: `https://rodeo.test/?embed=${SHARE_TOKEN}` });
  expect("an embed link on this server is accepted", embed.reply.result?.isError === false);
  const gallery = await open({ link: `https://rodeo.test/gallery/${GALLERY_ID}/small-shed` });
  expect("a gallery drawing on this server is accepted", gallery.reply.result?.isError === false);
  const other = await open({ link: "https://example.org/send/" + SEND_TOKEN });
  expect("a link to another site is refused with the plain message", other.reply.result?.isError === true && textOf(other.reply) === REFUSED_LINK);
  const lookalike = await open({ link: `https://rodeo.test.example.org/send/${SEND_TOKEN}` });
  expect("a look-alike host is refused", lookalike.reply.result?.isError === true);
  const badSend = await open({ link: "https://rodeo.test/send/short" });
  expect("a send link with a bad token is refused", badSend.reply.result?.isError === true);
  const badGallery = await open({ link: "https://rodeo.test/gallery/not-an-id" });
  expect("a gallery link with a bad id is refused", badGallery.reply.result?.isError === true);
  const notUrl = await open({ link: "not a link" });
  expect("text that is not an address is refused", notUrl.reply.result?.isError === true);
  const notText = await open({ link: 5 });
  expect("a link that is not text is refused", notText.reply.result?.isError === true);
  const creds = await open({ link: `https://user:pw@rodeo.test/send/${SEND_TOKEN}` });
  expect("a link with a user name in it is refused", creds.reply.result?.isError === true);

  // /assets answers cross-origin, for the sandboxed frame
  const asset = await fetch(`http://127.0.0.1:${port}/assets/mcp-viewer-abc123.js`);
  expect("/assets answers with Access-Control-Allow-Origin for any origin", asset.headers.get("access-control-allow-origin") === "*");
} finally {
  if (server) {
    await new Promise<void>((resolve) => {
      server?.close(() => resolve());
      server?.closeAllConnections();
    });
  }
  database().close();
  rmSync(dir, { recursive: true, force: true });
}

if (failures > 0) {
  console.log(`${failures} failed`);
  process.exit(1);
}
console.log("all good");
