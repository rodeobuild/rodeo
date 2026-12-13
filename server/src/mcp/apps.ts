// The chat viewer, as an MCP App: the show_viewer tool (its _meta points at the viewer), the ui://
// resource that holds the viewer page, and the check that decides which Rodeo link the viewer may
// load. The page itself is a Vite entry (web/mcp-viewer.html, web/src/mcpviewer): this file serves
// its built HTML with the addresses of its built files made absolute, because a chat host runs the
// viewer in a frame with no address of its own. The frame's origin is opaque, so the built files
// must answer cross-origin requests: registerViewerAssets adds that header to /assets.

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Hono } from "hono";
import { config } from "../config.ts";
import { MODERN_VERSION, errorReply, type Outcome, type RpcRequest } from "../../../web/src/features/mcp/rpc.ts";
import type { McpCallResult, McpTool } from "../../../web/src/features/mcp/wire.ts";
import { linkTarget, REFUSED_LINK } from "../../../web/src/mcpviewer/links.ts";

/** The viewer's address in MCP's ui:// scheme, and the MIME type MCP Apps requires for it. */
export const VIEWER_URI = "ui://rodeo/viewer.html";
export const VIEWER_MIME = "text/html;profile=mcp-app";

/** A tool with the MCP Apps _meta that McpTool doesn't type yet. */
export type ViewerTool = McpTool & { readonly _meta: Record<string, unknown> };

/** The one tool a chat host shows the viewer for. Its hints say it only looks and never reaches past this server. */
export const SHOW_VIEWER: ViewerTool = {
  name: "show_viewer",
  title: "Show a CAD file",
  description:
    "Opens Rodeo's viewer in the chat: a box where the person drops a CAD or 3D file, which is read in their browser (nothing is uploaded). The viewer shows the file as a picture they can turn, offers Save as in the other formats Rodeo writes, and then tells you the file's units, size and what it holds, so you can answer questions about it. Give link only for a Rodeo link the person sent or you were given: a send link (rodeo.build/send/…), a share link (rodeo.build/?share=…) or a gallery drawing (rodeo.build/gallery/…). Other links are refused.",
  inputSchema: {
    type: "object",
    properties: {
      link: { type: "string", description: "a Rodeo link to load in the viewer: a send, share or gallery link at rodeo.build" },
    },
    additionalProperties: false,
  },
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  _meta: {
    ui: { resourceUri: VIEWER_URI },
    // the alias ChatGPT's Apps SDK reads for the same resource
    "openai/outputTemplate": VIEWER_URI,
    "openai/toolInvocation/invoking": "Opening the viewer",
    "openai/toolInvocation/invoked": "Viewer open",
  },
};

/** The origins a link may come from: this server's own public address, and the app's when it has its own. */
function siteOrigins(): string[] {
  const origins = [new URL(config.publicUrl).origin];
  if (config.appUrl !== null) origins.push(new URL(config.appUrl).origin);
  return origins;
}

/** show_viewer: checks the link the tool was given (if any) and says what the viewer will do. The viewer itself loads the link. */
export function showViewer(args: Record<string, unknown>): McpCallResult {
  const link = args.link;
  if (link === undefined || link === null || link === "") {
    return text("The viewer is open in the chat. Ask the person to drop a CAD or 3D file onto it. The file is read in their browser, and the viewer then tells you what it holds.");
  }
  if (typeof link !== "string") return text("show_viewer's link must be a text address.", true);
  if (linkTarget(link, siteOrigins()) === null) return text(REFUSED_LINK, true);
  return text("The viewer is open in the chat and loads the drawing from the link. Once it has read the file, it tells you what it holds. The person can also drop another file onto it.");
}

/** The resource list: the one viewer page. */
export function resourceList(): { resources: unknown[] } {
  return {
    resources: [
      {
        uri: VIEWER_URI,
        name: "viewer",
        title: "Rodeo viewer",
        description: "Shows a CAD or 3D file in the chat: a picture to turn, Save as, and what the file holds.",
        mimeType: VIEWER_MIME,
      },
    ],
  };
}

/**
 * The viewer's HTML, read from the build. Its script and style addresses are made absolute, and the
 * site's origin is put in a meta tag, so the viewer knows which links are its own.
 */
export async function viewerHtml(): Promise<string> {
  const origin = new URL(config.publicUrl).origin;
  let source: string;
  try {
    source = await readFile(join(config.webDist, "mcp-viewer.html"), "utf8");
  } catch {
    return "<!doctype html><html><head><meta charset=\"utf-8\"><title>Rodeo viewer</title></head><body><p>The viewer isn't built on this server.</p></body></html>";
  }
  const meta = `<meta name="rodeo-origin" content="${origin.replace(/"/g, "&quot;")}">`;
  // the build writes its files' addresses relative (./assets/…) and some as root-relative (/assets/…): both become absolute
  return source.replace("<head>", `<head>${meta}`).replace(/(src|href)="(?:\.\/|\/)assets\//g, `$1="${origin}/assets/`);
}

/** The viewer's CSP: the site's own origin for scripts, styles, pictures and the fetch of a linked file, and no other. */
function viewerCsp(): { connectDomains: string[]; resourceDomains: string[] } {
  const origin = new URL(config.publicUrl).origin;
  return { connectDomains: [origin], resourceDomains: [origin] };
}

/**
 * resources/read: the viewer page for its ui:// address; a JSON-RPC error for any other address.
 * A modern request's answer says it is complete, as the other results do.
 */
export async function resourceRead(req: RpcRequest): Promise<Outcome> {
  const modern = isModern(req);
  const uri = req.params.uri;
  if (uri !== VIEWER_URI) {
    return { status: modern ? 400 : 200, reply: errorReply(req.id, -32002, "Resource not found", { uri }) };
  }
  const csp = viewerCsp();
  const contents = [
    {
      uri: VIEWER_URI,
      mimeType: VIEWER_MIME,
      text: await viewerHtml(),
      _meta: {
        ui: { csp, prefersBorder: true },
        // the names ChatGPT's Apps SDK reads for the same settings; its CSP shape is to confirm
        "openai/widgetCSP": { connect_domains: csp.connectDomains, resource_domains: csp.resourceDomains },
        "openai/widgetPrefersBorder": true,
      },
    },
  ];
  return { status: 200, reply: { jsonrpc: "2.0", id: req.id, result: withComplete({ contents }, modern) } };
}

/** resources/list as an answer to a request. */
export function resourceListReply(req: RpcRequest): Outcome {
  const modern = isModern(req);
  return { status: 200, reply: { jsonrpc: "2.0", id: req.id, result: withComplete(resourceList(), modern) } };
}

/** Serves the built files with the header a sandboxed frame needs to load them. Call before the editor's catch-all. */
export function registerViewerAssets(app: Hono): void {
  app.use("/assets/*", async (c, next) => {
    await next();
    // the viewer's frame has an opaque origin, so every script, style, worker and WebAssembly fetch is cross-origin
    c.res.headers.set("Access-Control-Allow-Origin", "*");
  });
}

/** Whether a request is in the modern protocol era (its _meta names 2026-07-28). */
function isModern(req: RpcRequest): boolean {
  const meta = req.params._meta;
  return isRecord(meta) && meta["io.modelcontextprotocol/protocolVersion"] === MODERN_VERSION;
}

/** A result, marked complete for a modern request. */
function withComplete(result: Record<string, unknown>, modern: boolean): Record<string, unknown> {
  return modern ? { resultType: "complete", ...result } : result;
}

function text(message: string, isError = false): McpCallResult {
  return { content: [{ type: "text", text: message }], isError };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
