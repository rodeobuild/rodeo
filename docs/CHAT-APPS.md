# Rodeo in ChatGPT and Claude: the chat viewer

Rodeo's MCP server can show a small viewer inside a chat. A person drops a CAD or 3D file on it, and it shows the file as a picture they can turn (3D) or pan (plan), offers Save as in the formats the converter writes, and tells the assistant what the file holds. It can also load a Rodeo send, share or gallery link.

The research behind the design is in the team notes (`chat-apps.md`, dated 2026-12-13). Items that research could not confirm are marked **to confirm** below. Nothing here has been submitted to either service.

## What is built

- **`show_viewer`**, a tool on `POST /mcp` (title "Show a CAD file"; `readOnlyHint` true, `destructiveHint` false, `openWorldHint` false). Its `_meta.ui.resourceUri` is `ui://rodeo/viewer.html`, with the `openai/outputTemplate` alias. Code: `server/src/mcp/apps.ts`, wired into `server/src/mcp/endpoint.ts`.
- **The resource `ui://rodeo/viewer.html`**, read through `resources/list` and `resources/read`, served as `text/html;profile=mcp-app`. Its `_meta.ui.csp` names only Rodeo's own origin, for `connectDomains` and `resourceDomains`.
- **The viewer page**: `web/mcp-viewer.html` and `web/src/mcpviewer/`. It speaks the standard `ui/*` protocol (2026-01-26) over `postMessage`, and nothing else.
- **Link rules**: `web/src/mcpviewer/links.ts`, used by both the server and the viewer. Accepted: `/send/<token>`, `/?share=<token>` and `/?embed=<token>`, and `/gallery/<id>`, all at Rodeo's own address. Anything else is refused.
- **Assets**: `/assets/*` answers with `Access-Control-Allow-Origin: *`, because a chat host runs the viewer in a frame with an opaque origin (`registerViewerAssets` in `apps.ts`).

To try it, the server must be reachable on a public HTTPS address (see the Claude checklist). The viewer's page is built by `web/vite.config.ts` (entry `mcpViewer`) and served from `web/dist/mcp-viewer.html`. Without a build it says "The viewer isn't built on this server."

## Known gaps, most important first

1. **Linked files do not load in a chat frame yet.** The viewer fetches a link's bytes from `/api/send/<token>/content`, `/api/s/<token>/content` or `/api/gallery/entries/<id>/download`. Those routes send no `Access-Control-Allow-Origin`, so the browser refuses the fetch and the viewer says "This chat can't load the link here." and offers **Open in Rodeo**. Fix: add the header to those three content routes (`server/src/send.ts`, `server/src/sharing.ts`, `server/src/gallery.ts`). Those files are not owned by this change. Verified in the browser stand-in: the refusal is what the frame shows.
2. **Downloads in a chat.** The viewer cannot tell whether the host lets a download through. After Save as it shows one line: "If nothing saved, this chat may block downloads." Whether the chat allows downloads is **to confirm**.
3. **WebAssembly, WebGL and workers in the host's frame.** The viewer uses WebAssembly readers and WebGL. Neither host's documents state whether these are allowed (research: NOT FOUND). The viewer says "This chat can't show 3D here." when WebGL is refused and offers the plan. The browser check used `wasm-unsafe-eval` in a stand-in CSP. That is a guess about the host, not a fact about either host. **To confirm** on a real account.
4. **Size.** The viewer's entry script is about 1.9 MB (minified, before gzip), since it pulls in the converter's readers; some readers are separate WebAssembly files loaded when a format needs them. Load time inside a chat has not been measured. Files over 100 MB are refused in the viewer.
5. **No worker in the frame.** The converter reads files in a worker. A frame's worker script must come from the same origin, which the frame does not have, so the viewer reads on its own page. A large file freezes the frame while it reads. The helpers in `web/src/mcpviewer/read.ts` are copies of `web/src/convert/page/worker.ts`'s, because that worker sets its own message handler and cannot be imported.
6. **Dropped files have no Open in Rodeo.** A dropped file is held only in the frame, and the frame has no storage that Rodeo's editor can read. Open in Rodeo is offered for linked files only.
7. **Gallery names.** A gallery drawing's link gives no file name, so the viewer reads its bytes by their content.
8. **`_meta.ui.domain` is not set.** Each host may need its own value (research B2 and A1). Left unset until a real host says what it wants.
9. **`resources` is not advertised.** `web/src/features/mcp/rpc.ts` answers `initialize` and `server/discover` with `capabilities: { tools }` only. A host may not call `resources/list` without the `resources` capability. This is in a file this change does not own; see the planner notes in the team report.
10. **Tool hints and names** (audit, below): `doc` and `edit` take a catch-all `method` parameter, which Claude's directory rejects. They need splitting before a Claude listing.

## Tool audit

Checked against the directories' rules in the research (`title`, explicit `readOnlyHint`, `destructiveHint` and `openWorldHint` booleans, names of 64 characters or fewer, no catch-all `method` tool).

| Tool | Result |
|---|---|
| `overview`, `api_docs`, `look_plan`, `look_3d`, `check_3d`, `render`, `commands`, `read_plan`, `measure_axo` | Fixed: `destructiveHint: false` added to the read-only hints in `web/src/features/mcp/bridge.ts` |
| `help`, `study` | Fixed: titles added in `bridge.ts` (they had none) |
| `doc` | **Not fixed.** Takes `method` (line 755 of `web/src/features/agents/tools.ts`). Split into one tool per read, or into a fixed list of reads. Claude rejects it as it is. |
| `edit` | **Not fixed.** Takes `method` (line 774 of `tools.ts`). Split per edit, as above. |
| `edit_batch`, `run_command`, `export_file`, `import_file`, `run_script`, `plugins`, `editor`, `copy_objects`, `lighting`, `axo_to_3d`, `build`, `attach_file` | Have a title and explicit hints (destructive ones marked). Not split further. |
| `list_drawings` (`server/src/mcp/endpoint.ts`, `LIST_DRAWINGS`) | **Not fixed.** Its hints have no `destructiveHint`. Add `destructiveHint: false` to that `annotations` line. |
| `use_drawing`, `show_viewer` | Complete. |
| Tool names | All 64 characters or fewer. |

## ChatGPT checklist

Source notes are the research (`chat-apps.md`), by section.

- [ ] **Turn on developer mode and create the connector as a plugin.** Plus button, "Add custom MCP server", then "Create as a plugin". Source: https://developers.openai.com/api/docs/guides/developer-mode (research A6). Plan eligibility: NOT FOUND, so **to confirm** on your account.
- [ ] **Use the address `https://rodeo.build/mcp` with OAuth.** Source: https://help.openai.com/en/articles/12584461-developer-mode-and-mcp-connectors (A6). OAuth 2.1 with PKCE S256 and the protected-resource metadata: https://developers.openai.com/apps-sdk/build/auth (A5).
- [ ] **Check the viewer renders at all.** ChatGPT is not in the MCP Apps host list in prose; the client matrix did not render (B3). Source: https://modelcontextprotocol.io/extensions/apps/overview. **To confirm.**
- [ ] **Check `ui://` is accepted by ChatGPT.** Official OpenAI docs did not state a URI scheme (A1: NOT FOUND). **To confirm.**
- [ ] **Check the CSP shape ChatGPT reads.** The viewer sends `openai/widgetCSP` with `connect_domains` and `resource_domains`, a snake-case shape assumed, not read from a page. Standard `_meta.ui.csp` is also sent. Source: https://developers.openai.com/apps-sdk/reference (A1). **To confirm.**
- [ ] **Check WebAssembly, WebGL and workers are allowed in the widget.** NOT FOUND in the official pages (A3). Source: https://developers.openai.com/apps-sdk/build/chatgpt-ui. **To confirm** in a real session.
- [ ] **Check file sizes and base64 limits for attachments** (not part of this build; NOT FOUND, A4).
- [ ] **Listing: privacy policy.** Required, published: https://developers.openai.com/apps-sdk/app-submission-guidelines (section 4.1). A privacy page on rodeo.build is the place (`/privacy`, not confirmed to be live from this change).
- [ ] **Listing: support contact** where users reach you (guidelines, section 2.2).
- [ ] **Listing: four URLs**: websiteURL, supportURL, privacyPolicyURL and termsOfServiceURL (https://developers.openai.com/apps-sdk/deploy/submission).
- [ ] **Verified publisher.** Submissions come from a verified individual or organisation (guidelines, section 2.1).
- [ ] **Demo account with sample data** (guidelines, section 1.4). The submission page asks for a dedicated test account, login URL and sign-in steps. The exact form is **to confirm**.
- [ ] **Five positive and three negative test cases**, each with a scenario, a prompt, expected tools and the result (deploy/submission).
- [ ] **A video walkthrough** as an accessible recording URL (deploy/submission). Screenshots: NOT FOUND, so **to confirm** whether they are asked for.
- [ ] **No advertisements in the app** (guidelines, section 5.4). The viewer has none.
- [ ] **Annotations on every tool** (guidelines, section 6.3). The `doc` and `edit` tools need splitting first (see the audit).
- [ ] **Plugin ZIP.** Packages with app references or lifecycle hooks cannot be submitted. An MCP connection is referenced as a plugin MCP connection (deploy/submission). **To confirm** the current flow: the guidelines say "plugins", a help page still says "app submissions".

## Claude checklist

- [ ] **Add the server as a custom connector.** Customize › Connectors, then add a custom connector with `https://rodeo.build/mcp`. Pro and Max users can add one; Team and Enterprise owners add it for the organisation. Source: https://support.claude.com/en/articles/11175166-getting-started-with-custom-connectors-using-remote-mcp (C1).
- [ ] **Make sure the server is reachable from Anthropic's addresses on HTTPS (port 443).** Private networks, VPNs and firewalled servers do not connect (C1). The address list is at https://platform.claude.com/docs/en/api/ip-addresses (linked, not read for this research).
- [ ] **Check the OAuth callback.** Claude's callback is `https://claude.ai/api/mcp/auth_callback`. Rodeo's OAuth code lists it as a client redirect (`server/src/oauth/shared.ts`) and checks each client's redirects (`server/src/oauth/clients.ts`). Whether a real Claude connection passes that check is **to confirm**. PKCE with S256 is used (C1).
- [ ] **Check that MCP Apps render inline for a URL-added connector.** The official pages show inline rendering for local servers in Claude Desktop, and say that custom connectors' inline rendering was NOT FOUND (C4: https://claude.com/docs/connectors/building/mcp-apps/getting-started). **To confirm** on a real account.
- [ ] **Check the organisation settings.** Side panels, entry points and embedded websites are not in every organisation (C4). Owners can turn off the tool calls that render interactive connectors (https://support.claude.com/en/articles/13454812-use-interactive-connectors-in-claude).
- [ ] **Mobile.** Inline cards are not on Claude Mobile yet (support article 13454812).
- [ ] **Submit to the directory**: portal https://claude.ai/directory/manage, choose MCP connector. A paid plan is needed; Team and Enterprise need an owner (C2: https://claude.com/docs/connectors/building/submission).
- [ ] **Tool annotations and names.** Every tool needs a `title` and the right hint; names up to 64 characters; a catch-all `method` tool is rejected (https://claude.com/docs/connectors/building/review-criteria, C2). See the audit: `doc` and `edit` must be split first.
- [ ] **Listing fields**: name up to 100 characters; one-liner up to 200; description up to 2,000; one to five categories; documentation URL; privacy policy URL (required); support contact; icon; URL slug (permanent once published) (C2).
- [ ] **Screenshots for an MCP App**: PNG, at least 1,000 px wide, three to five images cropped to the app's response, each with its prompt. No video or GIF (C2). The viewer's full-size stand-in shot is 1,000 px wide, but it is not a real host's screenshot: take the real ones on a real account.
- [ ] **Seven policy acknowledgements** must all be ticked (C2).
- [ ] **Test and launch.** Run every tool through MCP Inspector or as a custom connector, and confirm it in the portal (C2).
- [ ] **Test account.** Required only for a Verified review, which is asked for by email; NOT FOUND for the normal review (C2). **To confirm.**
- [ ] **Not in this build: file transfers.** A file sent from a chat to a connector needs a directory listing, an approved storage host, and the beta file extension (`io.modelcontextprotocol/files`). Custom connectors added by URL get no files (C3: https://claude.com/docs/connectors/building/files). The viewer takes files by drop, not from the chat.
- [ ] **Entry points and embedded websites** are available only under a Verified listing (C4). **To confirm** whether the viewer needs one.

## Open questions only a real account can answer

- Does ChatGPT run an MCP App whose address is `ui://`, and which CSP fields does it read?
- Does either host allow WebAssembly, WebGL and workers inside the frame, and what does the frame's CSP allow?
- Does either host let a download out of the frame?
- What does Claude do with a URL-added connector's inline app (side panel, inline card)?
- ChatGPT developer mode: which plans, and whether it is a plugin or an app now (research A6).

## How to test without a listing

1. Deploy the server to a public HTTPS address (`PUBLIC_URL`), and build the web app so `web/dist/mcp-viewer.html` exists.
2. In Claude: add the custom connector, then ask for the viewer in a chat. In ChatGPT: create the developer-mode connector as a plugin.
3. Drop a file. The viewer should show it, report its counts to the assistant, and offer Save as.
4. Give the assistant a send link: expect "This chat can't load the link here." until the content routes send the header (gap 1).
