# openvwx platform

The editor (`web/`) runs entirely in the browser and works with no server. The
server (`server/`) adds what needs one: optional accounts, cloud drawings with
version history, invites and live collaboration, crit-mode comments, public
share links and embeds, Rodeo Plus (the paid plan, `supporter` in the code), and the funding and sponsor
settings. The editor asks `GET /api/config` at start-up and shows only what
the server offers; on a static host (no server) the cloud features stay hidden.

Types for every payload below are in
[web/src/platform/protocol.ts](../web/src/platform/protocol.ts); the editor's
client for them is [web/src/platform/api.ts](../web/src/platform/api.ts).

## Running it

```bash
cd web && npm install && npm run build      # the editor, served by the server from web/dist
cd ../server && npm install
DATA_DIR=./data PUBLIC_URL=http://localhost:8080 npm start
```

During development run the editor with `npm run dev` in `web/` (port 5173): Vite
proxies `/api` to the server on 8080.

## Deploying on Coolify

One service serves the editor, the API and the collaboration socket from one
origin (so cookies and the socket need no CORS).

- New resource from this repository, build pack **Dockerfile**, base directory
  `/`, Dockerfile location `/server/Dockerfile`, port **8080**.
- Persistent storage mounted at **`/data`** (the database and every drawing).
- Environment variables as below (at least `PUBLIC_URL`).

`web/Dockerfile` still builds the editor alone as a static site (nginx), for a
host with no server.

## Environment

| Variable | Meaning |
| --- | --- |
| `PORT` | default 8080 |
| `PUBLIC_URL` | the site's address, e.g. `https://openvwx.app` (links in emails, OAuth callbacks, share links) |
| `APP_URL` | the editor's own address when the site has a landing page of its own, e.g. `https://app.rodeo.build` beside `PUBLIC_URL` `https://rodeo.build`. Then `PUBLIC_URL`'s `/` is the landing page, and the editor's links (`/?share=…`, sign-in results, any other path) go on to the app. The app's host must be a subdomain of the site's host (the server won't start otherwise), and every subdomain of the site's host then receives the session cookie (its `Domain` is the site's host). Sign-in still starts and ends on `PUBLIC_URL` for the providers, so their settings don't change; the sign-in lands on the app. Unset, or the same as `PUBLIC_URL`: the editor is at the root, as before. Localhost sites get no cookie `Domain` (browsers refuse one), so this is for real hostnames |
| `DATA_DIR` | default `/data`: `openvwx.db`, `blobs/`, and `assets/` (each build's assets, kept a week after a build last had them, so a page opened before a deploy can still load the parts it fetches later) |
| `WEB_DIST` | the built editor to serve; default `../web/dist` |
| `CORS_ORIGINS` | extra origins allowed to call the API with credentials (comma-separated), for development |
| `APP_ORIGINS` | the origins of Rodeo's native apps, allowed to call the API without credentials (comma-separated). Default `tauri://localhost,http://tauri.localhost,https://tauri.localhost`; see "Signing in from the apps" |
| `REDIRECT_HOSTS` | old or alternative hostnames (comma-separated, such as an earlier domain or `www.`) whose requests are sent on to the same path on `PUBLIC_URL` with a 301 |
| `CLIENT_IP_HEADER` | the header holding the visitor's address, for sign-in rate limits: `cf-connecting-ip` behind Cloudflare. Without it, the last `X-Forwarded-For` hop is used |
| `ADMIN_EMAILS` | comma-separated: these accounts may use the admin page (`/admin`), set funding and the sponsor, and read feedback and error reports |
| `REPORTS_TOKEN` | a secret that reads and clears error reports as a bearer token, without an admin's sign-in (`server/scripts/reports.ts`) |
| `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_EMAIL_TOKEN` | send mail through Cloudflare Email Sending's HTTPS API (a token with Email Sending: Edit); used before `SMTP_URL`, and the way to send from hosts that block outgoing SMTP (Hetzner Cloud blocks 25 and 465, and Cloudflare's SMTP takes only 465) |
| `SMTP_URL`, `MAIL_FROM` | email sign-in links and invites (`smtp://user:pass@host:587`, or `smtps://…:465`). Without them, email sign-in is off in production, and in development the links are printed to the log |
| `MAIL_DOMAINS` | comma-separated domains mail is sent from and received at, for the admin Mail tab (lower case; default: the host of `PUBLIC_URL`) |
| `MAIL_INBOUND_SECRET` | the bearer secret Cloudflare's mail Worker sends with each received message to `POST /api/mail/inbound` (Email Routing: a Worker with `email()`); unset, receiving is off |
| `MAIL_API_BASE` | tests only: where Cloudflare's send API is taken to be (ignored when `NODE_ENV=production`) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | "Sign in with Google" (redirect URI `PUBLIC_URL/api/auth/oauth/google/callback`) |
| `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET` | "Sign in with Microsoft" (common tenant; `…/oauth/microsoft/callback`) |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | "Sign in with GitHub" (`…/oauth/github/callback`) |
| `INDEXNOW_KEY` | the IndexNow key (8 to 128 letters, digits or hyphens). Unset, the server keeps one in `DATA_DIR/indexnow-key.txt` (made the first time) |
| `INDEXNOW_ENDPOINT` | where the IndexNow pass posts the URLs (default `https://api.indexnow.org/indexnow`); tests point it at a stub |

Search engines (`server/src/seo.ts`): the site serves `/sitemap.xml` (an index of `/sitemap-pages.xml`,
`/sitemap-convert.xml`, `/sitemap-guide.xml` and `/sitemap-gallery.xml`), `/robots.txt`, `/llms.txt`, and the
key file at `/<key>.txt`. In production on an https address, a minute after start the server reads its own
sitemaps and posts the pages that are new or changed since the last pass to IndexNow (Bing, Yandex, Seznam,
and the search that feeds ChatGPT). The list of what was sent is `DATA_DIR/indexnow-sent.json`; a failed post
is tried again on the next start. It is never called from development or tests.
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Rodeo Plus; webhook at `PUBLIC_URL/api/billing/webhook` (events `checkout.session.completed`, `customer.subscription.updated`, `customer.subscription.deleted`) |
| `STRIPE_PRICE_MONTHLY`, `STRIPE_PRICE_YEARLY` | the plan's Stripe price ids |
| `SUPPORTER_MONTHLY_LABEL`, `SUPPORTER_YEARLY_LABEL` | prices as shown, default `£2/month`, `£15/year` |
| `PLUS_CREDIT_MONTHLY` | what a Rodeo Plus member is given each month as AI and render credit, in `AI_CURRENCY` (default `0`: off). Needs Stripe and AI credit on. See "Rodeo Plus credit" below |
| `DRIVE_GOOGLE_CLIENT_ID`, `DRIVE_GOOGLE_API_KEY`, `DRIVE_GOOGLE_APP_ID` | opening and saving in Google Drive from the browser (Picker; scope `drive.file`) |
| `DRIVE_MICROSOFT_CLIENT_ID` | opening and saving in OneDrive from the browser (SPA app registration, redirect `PUBLIC_URL/`, scope `Files.ReadWrite`) |
| `FREE_FILES`, `FREE_BYTES`, `FREE_VERSIONS`, `FREE_SHARE_LINKS` | free plan limits (defaults 5, 250 MB, 10, true) |
| `SUPPORTER_FILES`, `SUPPORTER_BYTES`, `SUPPORTER_VERSIONS` | Rodeo Plus limits (defaults 0 = no limit, 20 GB, 0 = all) |
| `MAX_UPLOAD_BYTES` | largest drawing or cloud render job accepted (default 1 GB). The editor sends anything over 8 MB in parts, since Cloudflare takes at most 100 MB a request |
| `FUNDING_CURRENCY` | the currency of the landing page's suggested amounts, default `GBP` |
| `FUNDING_LINKS` | donation links, comma-separated `Label\|https://…` pairs, e.g. `Ko-fi\|https://ko-fi.com/you,GitHub Sponsors\|https://github.com/sponsors/you`. The landing page's support section (with `APP_URL`) uses them too: the first link whose label does not say "month" takes its suggested one-off amounts (a Stripe pay-what-you-want payment link gets the amount filled in through `prefilled_amount`), links labelled with an amount a month (`£10 a month\|https://…`, up to four) become its monthly amounts, shown first, and a link whose label says "manage" or "cancel" (`Manage a monthly gift\|https://billing.stripe.com/p/login/…`, Stripe's customer portal sign-in page) is offered beside them as the way to stop one. With no link, the page has no support section. It shows no goal or total |
| `SPONSOR_CONTACT` | where to ask about sponsoring: an email address or a web address. While there is no sponsor (and no Carbon ad), the start hub's ad slot, the guest bar's end and the landing page's sponsors row show as open, with Enquire leading here: to a web address as a link; to an email address through the editor's enquiry form (`POST /api/sponsor/enquiry`, sent on by the server with Reply-To set to the sender), or a mail from the landing page. An admin's setting on the Funding and sponsor tab comes first; with neither, no open slot is shown |
| `CARBON_SERVE`, `CARBON_PLACEMENT` | the start hub's ad from Carbon Ads (carbonads.net): the two codes Carbon gives the site once it is accepted. A sponsor an admin sets takes the slot first; Rodeo Plus members see no ad |
| `AI_API_KEY` (or `OPENROUTER_API_KEY`) | the server's key for the Agents panel's models; without it the panel says the agents aren't set up. It never leaves the server. Set a credit limit on the key at the provider |
| `AI_BASE_URL` | an OpenAI-compatible endpoint, default `https://openrouter.ai/api/v1`. AI credit needs OpenRouter: it reports what each request cost |
| `AI_PLANNER_MODEL`, `AI_WORKER_MODEL` | the model that plans and talks, and the one its subagents run on (defaults `anthropic/claude-opus-5.6`, `anthropic/claude-haiku-5.5`) |
| `AI_MODELS` | further models a user may pick, comma-separated (default `anthropic/claude-sonnet-5.6`, a cheaper planner) |
| `AI_EFFORT` | how hard Anthropic's models think on each step when the server calls Anthropic itself: `low`, `medium` (default), `high`, `xhigh` or `max`. Thinking is most of what a run costs |
| `AI_KEEP_THINKING` | `on`: each step's thinking goes back to the model on the next, so it goes on from its own reasoning; `off` (default). On a measured run it doubled the cost (kept thinking is read again as input on every step) without shortening the steps |
| `AI_ACCESS` | who may use the agents: `all` signed-in users (default), `supporters` (Rodeo Plus) or `admins` |
| `AI_REQUESTS_PER_HOUR`, `AI_REQUESTS_PER_DAY` | model requests per user (defaults 300 and 2000; one agent step is one request) |
| `AI_CREDIT` | `on` (default): the agents are paid for with AI credit users top up through Stripe (section 5 of SETUP.md); `off`: free to every allowed user within the request limits, paid from the key |
| `AI_CURRENCY` | what credit is sold in, default `gbp` (a currency with pence or cents) |
| `AI_USD_RATE` | one US dollar in that currency, default `0.8`; providers charge in dollars. Keep it at or above the real rate |
| `AI_MARKUP`, `AI_MARKUP_PLUS` | what a request costs a user against what the provider charged: defaults `1.3` (30% more) and `1.15` for Rodeo Plus. It covers Stripe's fee, OpenRouter's fee on buying its credit, and exchange |
| `AI_TOPUPS` | the top-up amounts offered, comma-separated, default `5,10,20` |
| `AI_HOLD` | the credit a request needs to start, held while it runs, default `0.25` |
| `VOICE_TRANSCRIBE` | `on` (default): voice commands in browsers with no speech recognition of their own (Firefox, and Brave when its service fails) send the recording to `POST /api/voice/transcribe`, which has an audio model at `AI_BASE_URL` write it down, charged to AI credit; `off`: those browsers can't use voice. Needs `AI_API_KEY` (Anthropic's models don't take audio) |
| `VOICE_MODEL` | the speech-to-text model, default `google/gemini-3.1-flash-lite` (`openai/whisper-large-v3-turbo` with `VOICE_API=transcriptions`) |
| `VOICE_API` | `chat` (default): an audio-capable chat model, given a prompt and the drawing's class and layer names; `transcriptions`: OpenRouter's speech-to-text endpoint, cheaper and quicker, without the names |
| `VOICE_EFFORT` | the chat model's reasoning effort, default `none`; `off` sends none (for a model that rejects it) |
| `VOICE_REQUESTS_PER_HOUR`, `VOICE_REQUESTS_PER_DAY` | recordings per user (defaults 120 and 600), and at most 20 a minute |
| `RENDER_URL`, `RENDER_SECRET` | cloud renders: the GPU worker's endpoint (`modal deploy cloudrender/worker.py` prints it) and the secret it checks (the Modal secret `rodeo-render`). Without both, Render Image offers only this computer. Credit (`AI_*` above) is on with them even without an AI key |
| `RENDER_GPU` | the GPU a job runs on, as Modal names it, default `L40S` |
| `RENDER_USD_PER_HOUR` | what an hour of it costs at Modal with the worker's CPU and memory, default from the GPU (L40S about $2.11) |
| `RENDER_STARTUP_SECONDS` | seconds of a container's start charged on top of what the worker counts, default `15` |
| `RENDER_MAX_MINUTES` | the longest a job may run, default `60` |
| `RENDER_JOBS_PER_USER` | jobs one user may have running at once, default `2` |
| `RENDER_KEEP_DAYS` | days the pictures are kept on the server, default `7` |

Funding (the donation links and their currency) and the sponsor (the start hub's ad, the landing
page's sponsors row and, with `strip`, a line under the drawing that anyone can close) are set by an admin
(`PUT /api/admin/funding`, `PUT /api/admin/sponsor`, `PUT /api/admin/sponsor-contact` for where
enquiries go, or Help > Funding and Sponsor Settings in the editor) and kept in the database. Rodeo shows no goal or total and keeps no count of
donations: Stripe has them. The webhook logs paid checkouts with the metadata
`kind=donation` (a donation Payment Link), so a monthly gift never grants Rodeo Plus, and keeps the
name typed for the sponsor wall.

The sponsor wall is `/sponsors` (web/sponsors.html, web/src/sponsors, server/src/sponsorWall.ts): the
sponsor, the website sponsors' logos (`PUT /api/admin/sponsor-logos`, also a row on the landing page),
and the names of people who gave, every month or once. A name comes from the donation links' optional
text field with the key `wallname` (docs/SETUP.md, step 5), waits in `sponsor_names` (schema V21), is
emailed to `ADMIN_EMAILS`, and is on the wall once an admin says yes on the Funding and sponsor tab.
A monthly gift that stops moves its name to the one-off ones. No amount is kept or shown.
A sponsor and each logo can have a second picture, `imageLight`, for light backgrounds.

Admins also post, edit and delete the start hub's
announcements on the admin page's Announcements tab (`PUT /api/admin/announcements`); one can
also show once as a bar across the top of the editor until a date (`bannerUntil`).

Anyone can send a bug report or feature request from Help > Report a Bug… / Request a
Feature… or the start screen. Reports are kept in the database and listed for admins on
the admin page's Feedback tab; with SMTP set up, each one is also emailed to `ADMIN_EMAILS`, with
Reply-To set to the sender's address when they gave one.

A report sent from the card after a file failed to open (`features/feedback/check.ts`) carries
`failure: { file, error }`, the error with the file's name taken out. The server files it under a
group (`web/src/platform/failures.ts`: the file's kind and the error with numbers and offsets
made `#`, years kept), and at start-up files older reports from the card by their `file` detail.
The Feedback tab's "Waiting on a fix" lists each group with new reports; **Tell them** sends
everyone in it who gave an email one message (`{file}` becomes the files they sent, Reply-To the
admin), records `notifiedAt` and marks the group's reports done. An address whose mail fails stays
waiting.

The editor also reports errors on its own (`web/src/app/reports.ts`): errors nothing caught,
failures the user was shown (a render, a cloud save, opening a drawing), and saves that took
over 30 s. Each carries the build, browser, GPU, memory and view, and a trail of what happened
just before (toasts, console warnings, freezes, lost WebGL contexts, parts that wouldn't load);
never the drawing, and names in quotes are blanked out. The server files its own 500s the same
way. Reports of one error are grouped; admins read them on the admin page's Errors tab, each new
error is one line in the server log and (with SMTP) an email to `ADMIN_EMAILS`, and
`node server/scripts/reports.ts` lists them from a terminal with `REPORTS_TOKEN`. API requests
over 8 s or failing with a 5xx are logged with their size and time.

## Signing in from the apps

The desktop, iPhone, iPad and Android apps sign in through Rodeo's own OAuth server, as the built-in
client `rodeo-app` (never stored: its redirect addresses are `build.rodeo.app:/signed-in`, the phone and
tablet apps' scheme, and `http://127.0.0.1/signed-in`, the desktop app's loopback listener on any port).
The app exchanges the code and keeps the refresh token itself; the editor page only holds the one-hour
access token. That token is for the API resource, `PUBLIC_URL`'s origin plus `/api`, with the scope
`account`, and it signs in `/api` requests sent with `Authorization: Bearer`. The cookie session still
comes first, and a token signs in nothing outside `/api/`, so the OAuth pages stay cookie-only. Every
other app gets the MCP resource (`/mcp`, scope `drawings`) and can never get a token that `/api`
accepts; each resource refuses the other's tokens. Admin routes refuse a request signed in by a token
(403), and `POST /api/auth/logout` with the token ends its connection. The app's sign-in page offers the
email form only (`signin=email`, which the iPhone and iPad app sends for an App Store rule). The
origins in `APP_ORIGINS` get CORS without credentials, since they never send the cookie.

## REST API

Everything is under `/api`, JSON unless it says bytes. Errors answer
`{ error, code? }` with a 4xx/5xx status (`code`: `auth` sign in, `forbidden`,
`limit` plan limit, `plan` needs Rodeo Plus, `conflict` newer version,
`not_found`). Signing in sets an HttpOnly session cookie. Requests that change
anything must send the header `X-Requested-With: openvwx` (a CSRF guard).

### Account

| | |
| --- | --- |
| `GET /health` | `{ ok, version }` |
| `GET /config` | `ServerConfig` (its `announcements`: the start screen's news, newest first) |
| `GET /me` | `{ user: User \| null }` |
| `PATCH /me` `{ name }` | `{ user }` |
| `DELETE /me` | deletes the account and everything it owns |
| `POST /auth/email` `{ email, redirect?, from? }` | emails a sign-in link and a six-digit code (both valid 15 minutes); `from` is where in the editor it was asked for |
| `POST /auth/email/code` `{ email, code }` | signs in with the code from that email (spaces ignored); single use, and five wrong codes spend the link. 400 `bad_code` for any wrong, spent or expired code; 429 `rate_limited` beyond 10 an hour per address |
| `GET /auth/email/callback?token&redirect` | signs in, redirects (redirect must be a path on this site) |
| `GET /auth/oauth/:provider?redirect&from` | starts OAuth (`google`, `microsoft`, `github`) |
| `GET /auth/oauth/:provider/callback` | finishes it, redirects |
| `POST /auth/logout` | |

### Drawings

| | |
| --- | --- |
| `GET /files` | `{ files: CloudFile[] }`, own and shared with the caller, newest first |
| `POST /files` bytes, header `X-File-Name` (URI-encoded) | `{ file }` (a first version) |
| `GET /files/:id` | `{ file, members }` |
| `PATCH /files/:id` `{ name }` | `{ file }` |
| `DELETE /files/:id` | owner only |
| `GET /files/:id/content?version=` | bytes; headers `X-Version-Id`, `X-Collab-Seq` |
| `PUT /files/:id/content` bytes | `{ file, version }`; headers `X-Base-Version` (409 `conflict` if the head moved on), `X-Version-Label`, `X-Collab-Seq` (a save from a live session: holds every change up to that seq; without it the save comes from outside the session, see [Live collaboration](#live-collaboration)), `X-Autosave` (`keep`: an autosave; `replace`: an autosave that also deletes the version before it when that was an unnamed autosave, if the save is checked against the head by `X-Base-Version` or `X-Collab-Seq`. The editor sends `replace` for drawings over 100 MB, which are autosaved every 15 minutes rather than every 2) |
| `GET /files/:id/versions` | `{ versions }`, newest first |
| `POST /files/:id/versions/:vid/restore` | a new head version with that content |
| `PATCH /files/:id/versions/:vid` `{ label }` | `{ version }` |
| `PUT /files/:id/thumbnail` PNG (≤ 512 KB) / `GET` | the drawing's preview |

`POST /files`, `PUT /files/:id/content` and `POST /render/jobs` take their bytes as the body,
or with no body and `X-Upload-Id` naming an upload sent in parts:

| | |
| --- | --- |
| `POST /uploads`, header `X-Upload-Size` | `{ id }`; 413 `too_large` past `MAX_UPLOAD_BYTES` |
| `PUT /uploads/:id?offset=n` bytes (≤ 64 MB) | `{ size, total }`; 409 `offset` unless `n` is where the last part ended. A part cut off on the way is dropped, so it can be sent again |
| `GET /uploads/:id` | `{ size, total }`: how much has arrived |

An upload is used once, and dropped when unused for an hour.

### Sharing

| | |
| --- | --- |
| `GET /files/:id/members` | `{ members }` |
| `PATCH /files/:id/members/:userId` `{ role }` | owner only |
| `DELETE /files/:id/members/:userId` | owner, or the member leaving |
| `POST /files/:id/invites` `{ role, email? }` | `{ invite }` (owner or editor; emailed when `email` is given) |
| `GET /invites/:token` | `{ fileName, role, inviterName }` |
| `POST /invites/:token/accept` | `{ file }` (signed in) |
| `GET /files/:id/shares` | `{ shares }` |
| `POST /files/:id/shares` `{ allowDownload }` | `{ share }` (403 `plan` without share links) |
| `DELETE /shares/:token` | revokes it |
| `GET /s/:token` | `SharedFile` (public) |
| `GET /s/:token/content` | bytes of the head version (public) |
| `GET /s/:token/poster` | the link's still preview, else the drawing's thumbnail, else a redirect to the icon (public) |
| `GET /s/:token/turntable` | the link's turning GIF, else a redirect to the poster (public) |
| `GET /shares/:token/preview` | `SharePreview` (owner or editor) |
| `PUT /shares/:token/poster?width&height` PNG or JPEG ≤ 1 MB | 204 (owner or editor) |
| `PUT /shares/:token/turntable?width&height` GIF ≤ 4 MB | 204 (owner or editor) |
| `GET /oembed?url=&maxwidth=&maxheight=` | oEmbed JSON for a share or embed address (public) |

### Embeds

Options, all optional, in this canonical order (`OPTION_KEYS`). Unknown or invalid values are ignored (the default applies).

| key | values | default | meaning |
| --- | --- | --- | --- |
| `view` | `2d`, `3d` | as the drawing opens | start in the 2D drawing or the 3D view. `3d` falls back to 2D when WebGL is missing or the drawing has no 3D model |
| `layer` | a layer id, a design layer's name, a sheet's number or a sheet's title | as saved | the active layer or sheet. `sheet=` is accepted as an alias when `layer` is absent |
| `at` | `x,y,span` (document units; span = width shown, > 0) | fitted | the 2D view's centre and width |
| `cam` | `px,py,pz,tx,ty,tz` (document units) | fitted | the 3D camera's position and the point it looks at |
| `preset` | `top bottom front back left right iso leftIso rightRearIso leftRearIso lowerRightIso lowerLeftIso lowerRightRearIso lowerLeftRearIso` | `iso` | the 3D standard view when there is no `cam` |
| `render` | `shaded textured hidden dashed wireframe sketch` | the visitor's 3D render mode | the 3D render mode |
| `rotate` | `1` (also `true` or present with no value) | off | turn slowly in 3D until touched |
| `theme` | `auto`, `light`, `dark` | `auto` | the controls' look (`auto` follows the visitor's system) |
| `ui` | `full`, `min`, `none` | `full` | `full`: name, layer picker, 2D/3D, Fit, Turn, Full Screen, Open in Rodeo. `min`: Open in Rodeo and Full Screen. `none`: a small Rodeo mark only |

Every message is a plain object with `rodeo: 1` and a `type`.

Viewer → host (`window.parent.postMessage(msg, "*")`, only when framed; the data is the share's public data):

- `{ rodeo: 1, type: "ready", name, owner /* string or null */, view: "2d" | "3d", layers: [{ id, name, kind }] }`
- `{ rodeo: 1, type: "view", view: "2d" | "3d" }` whenever 2D/3D changes
- `{ rodeo: 1, type: "selection", objects: [{ id, name, type, layer, className }] }` (at most 50; clicks select in 3D)
- `{ rodeo: 1, type: "error", message }`

Host → viewer (accepted only when `event.source === window.parent`):

- `{ rodeo: 1, type: "setView", view: "2d" | "3d", preset?: <preset> }`
- `{ rodeo: 1, type: "fit" }`
- `{ rodeo: 1, type: "rotate", on: boolean }`
- `{ rodeo: 1, type: "layer", layer: "<id, name, sheet number or title>" }`

Nothing a host sends can change the drawing, sign in, or navigate.

### Crit mode

| | |
| --- | --- |
| `GET /files/:id/comments` | `{ comments }` (members) |
| `POST /files/:id/comments` `NewComment` | `{ comment }` (owner, editor, reviewer); sent to the live session too |
| `PATCH /comments/:cid` `{ body?, resolved? }` | `{ comment }` |
| `DELETE /comments/:cid` | author or owner |
| `POST /files/:id/audio` audio bytes (≤ 5 MB) | `{ id }`, a voice note for a comment |
| `GET /audio/:id` | the audio (members) |

### Rodeo Plus and funding

| | |
| --- | --- |
| `POST /billing/checkout` `{ interval: "month" \| "year" }` | `{ url }` of Stripe Checkout |
| `POST /billing/portal` | `{ url }` of the Stripe customer portal |
| `POST /billing/webhook` | Stripe events (signature checked) |

**Rodeo Plus credit** (`PLUS_CREDIT_MONTHLY`, `plusCredit.ts`). A member gets the amount as AI and render credit, in
the credit's currency, when Plus starts and then on the same day of each following month while Plus runs. It is for
members whose Plus comes from a Stripe subscription on `STRIPE_PRICE_MONTHLY` or `STRIPE_PRICE_YEARLY` as they are set
now: a comped Plus (an admin's grant) gets none, and neither does a subscription on any other price, so members who
joined at an old price keep that price and get no credit. A yearly member gets it monthly, not all at once. A month
is given once, whatever calls for it: the webhook when Plus starts or renews, the housekeeping tick for every paying
member, and `GET /ai/credit` when the member reads their credit. A subscription set to end at its period end gets no
further month, and nothing is given after `supporter_until`; the credit already given stays after a cancel.
Schema V18 keeps the price and the month Plus started on each user (`users.supporter_price`, `users.supporter_since`,
set from the subscription by the webhook) and one `plus_credit_grants` row per month given. `GET /config` says
`plusCredit` (0 when it is off, or when billing or credit is off); `GET /ai/credit` says `plusNext`, the next month
and its day, when one is due.
| `PUT /admin/funding` `Funding` | admins |
| `PUT /admin/sponsor` `Sponsor \| null` | admins |
| `PUT /admin/sponsor-contact` `{ contact }` | admins; an email or web address for sponsor enquiries, `""` for none; answers `{ sponsorContact }` |
| `PUT /admin/sponsor-logos` `SponsorLogo[]` | admins; the whole list (at most 40) in the order shown; answers `{ logos }` |
| `GET /sponsors` | anyone; the sponsor wall (`SponsorWall`): the sponsor, the logos, the names shown, and where to enquire |
| `GET /admin/wall` | admins; every name given for the wall, newest first: `{ names: AdminWallName[] }` |
| `POST /admin/wall` `{ name, kind }` | admins; adds a name by hand (`kind` is `"month"` or `"once"`), shown at once |
| `PATCH /admin/wall/:id` `{ name?, kind?, status? }` | admins; rewords or moves a name, or shows or hides it (`"shown"`, `"hidden"`) |
| `DELETE /admin/wall/:id` | admins; deletes a name for good |
| `PUT /admin/announcements` `Announcement[]` | admins; the whole list (at most 20), newest first; answers `{ announcements }` |

### Cloud renders

Render Image's Photoreal jobs can run on a GPU at Modal instead of the user's computer. The
editor packs what the 3D view shows (web/src/features/render/pack.ts: the visible triangles,
textures, light objects, Site Context, the Render palette's settings, the sun and the shots)
and uploads it. The server holds from the user's credit what the job's time limit could cost,
cutting the limit to what they can pay, and starts it on the worker (cloudrender/worker.py:
headless Chrome on the GPU running web/render-worker.html, the same engines as the editor). It
polls the job every 2 s, keeps the pictures under `DATA_DIR/renders/` for `RENDER_KEEP_DAYS`,
and charges the seconds it ran plus `RENDER_STARTUP_SECONDS`, never more than it held. A job
that fails is not charged; a cancelled one is charged for the time it ran.

| | |
| --- | --- |
| `POST /render/jobs` | the gzipped pack, with `X-Render-Job: NewRenderJob` (URL-encoded JSON); `{ job: RenderJob }`. 402 `credit` when the credit can't pay for 90 s, 429 `busy` past `RENDER_JOBS_PER_USER` |
| `GET /render/jobs` | `{ jobs: RenderJob[] }`, the user's latest 50 |
| `GET /render/jobs/:id` | `{ job }`, with its progress and a small picture so far while it runs |
| `POST /render/jobs/:id/stop` `{ mode: "finish" \| "cancel" }` | Finish now keeps the picture in hand; Cancel discards it |
| `GET /render/jobs/:id/pictures/:n` | a picture it made (PNG or JPEG) |
| `DELETE /render/jobs/:id` | a finished job and its pictures |

To change the worker, build the editor and deploy it: `cd web && npm run build && cd .. &&
modal deploy cloudrender/worker.py`. The worker bakes in `web/dist`, so render changes reach
cloud renders only when it is deployed again. To try a job without the server:
`modal run cloudrender/worker.py --pack job.pack.gz`.

### Voice commands

The editor turns speech into text in the browser where it can (Chrome, Edge, Safari) and sends
only the words to the agent (`/ai/chat`). Where it can't, it records while the voice key is held
and sends the recording here, which passes it once to the speech model and keeps nothing.
`GET /config` says whether it can: `voice: { transcribe, by }`.

| | |
| --- | --- |
| `POST /voice/transcribe` `VoiceTranscribeRequest` | signed in; 16 kHz mono 16-bit WAV in base64, up to 30 s; `VoiceTranscript` `{ text, charged, balance }`, charged in the credit's currency with the model `voice <model>` in the ledger. 400 `bad_audio`, 402 `credit`, 403 `forbidden`/`plan` (`AI_ACCESS`), 413 `too_long`, 429 `rate_limited`, 503 `not_configured` or `provider_down` |

### Feedback

| | |
| --- | --- |
| `POST /feedback` `NewFeedback` | anyone, signed in or not; 10 an hour per address (and per account); the optional `context` keeps only the keys in `FEEDBACK_CONTEXT_KEYS` |
| `GET /admin/feedback` | admins; `{ feedback: Feedback[] }`, the newest 500 |
| `GET /admin/feedback/:id/file` | admins, or `Authorization: Bearer REPORTS_TOKEN`; the file the report was sent with. A file that stops coming part way is kept as far as it came an hour after its last part: it answers with `X-File-Partial: <n> of <size> bytes came` and saves as `name (partial).ext`. `X-File-Size` is the size it was said to be. The list's `file.state` is `arriving`, `whole`, `partial` or `gone`. 404 while it is still arriving |
| `PATCH /admin/feedback/:id` `{ status: "new" \| "done" }` | admins; `{ feedback }` |
| `POST /admin/feedback/notify` `FeedbackNotify` | admins; emails everyone waiting on a failure group and marks its new reports done; `FeedbackNotified` |
| `DELETE /admin/feedback/:id` | admins |

### Error reports

| | |
| --- | --- |
| `POST /reports` `NewErrorReport` | anyone; 60 an hour per address (and per account) |
| `GET /admin/reports` | admins or `Authorization: Bearer REPORTS_TOKEN`; `{ groups: ErrorReportGroup[] }`, the latest error first, each with its latest report in full |
| `GET /admin/reports?group=<fingerprint>` | `{ reports }`: the latest 20 of one error |
| `DELETE /admin/reports/:fingerprint` | clears an error once it is fixed |

### Admin page and visits

The admin page is `/admin` (web/admin.html, web/src/admin), a page of its own for the accounts
in `ADMIN_EMAILS`, also reached from the editor's Help > Admin Panel… (the only admin item left
in the editor). Its side bar has three groups of tabs:

- Analytics. Live: who is in the editor now on a globe, with each visitor's place, device, way
  in and time in, the last hour, today so far and live editing sessions. Overview: visitors a
  day, sign-ups, what leads to sign-ups (where in the editor each sign-in was started, from the
  prompt coming on screen to the account, and how the save-to-cloud prompt, the Work Like offer
  and the start screen's layout picker fare), the AI credit bought, given, used and still owed,
  and where visitors came from.
  Audience: visitors by country and city on a globe, accounts in Rodeo each day, week and month,
  the hours people come, visit lengths, a funnel from visiting to paying, weekly sign-up cohorts
  and new against returning members. Revenue: Rodeo Plus, credit bought and taken against what
  the providers charged, use by model, cloud renders and the top spenders. Usage: cloud drawings,
  versions and storage, the gallery, comments, merge requests and agents.
- Manage. People lists the accounts (an account's facts say where it signed up from), and an
  account's panel gives or takes back credit (with a note the user sees, and an email if
  wanted), gives Rodeo Plus for a while, signs it out
  everywhere, suspends it or deletes it. Feedback and Errors are the bug reports and the error
  reports; Gallery the moderation queue; Announcements and Funding and sponsor what the editor
  shows.
- Server. Settings sets the credit new accounts start with and makes tagged links; System shows
  the server's health, what it is set up with, and the admin log: every step an admin took.

The privacy page is `/privacy` (web/privacy.html), linked from Help > Privacy…, the sign-in
dialog, Account…, AI Credit… and Rodeo Plus. It says in plain words what the server keeps and who
else sees it, checked against the code: when a feature changes what is sent, kept or shared
(a new sign-in provider, a new processor, a retention period), change the page with it.

Visits come from the editor (web/src/app/visits.ts): a word when it opens, each minute while it
is in front, when a drawing opens (its kind only), how the check after a file comes in was
answered, when one of its prompts comes on screen, is taken up or is closed (the start screen's
free-account block and layout picker, the save-to-cloud prompt, the Work Like offer: the layout's
name where there is one, nothing else), and when the sign-in dialog is opened and a way in chosen,
with where in the editor that was. The last three are counts a day and nothing more, and so are
the sponsor's places (the start screen's card, the line under the drawing, and the landing page's
row, which sends event `"site"` and makes no visit): shown, followed, closed. No cookie,
nothing kept on the device:
the server knows a visitor by a hash of their address and browser with a salt that changes each
day, so a person counts once a day and can't be followed across days. Where a visit came from
is the country Cloudflare names (`CF-IPCountry`) and, when its "Add visitor location headers"
managed transform is on, the city, region and a position rounded to 0.1° (about 10 km); without
them the globes place visitors at their country's middle. Admins' own visits, crawlers and test
browsers (`navigator.webdriver`) aren't counted. Rows are kept 400 days.

What leads to accounts: a sign-in says where in the editor it was started (`from`, one of
protocol.ts `SIGN_IN_SOURCES`: the start screen's block, a Sign in button, the save-to-cloud
prompt, a command that needs an account). The server keeps it on an account that sign-in makes
(`users.signup_source`; an emailed link carries it in `magic_links.source`, a provider's in the
OAuth cookie), and counts a sign-in by someone who already had an account as `signin:back:<from>`
in `visit_counts`. An account made some other way (the gallery, an agent's sign-in page) or
before this was kept has none.

The converter pages send their own event, `convert`, with a `step` (`read`, `readfail`, `done`,
`fail`, `edit`) and format codes (`from`, and `to` for a conversion: lower-case letters and digits,
one to eight; anything else is a 400). They are day counts only: `convert:read:<from>`,
`convert:readfail:<from>`, `convert:done:<from>to<to>`, `convert:fail:<from>to<to>` and
`convert:edit:<from>`, and a read counts as a file opened on the visit's row. A file that fails to
open in the editor is counted with its reason, `fail:<kind>:<reason>` (protocol.ts `FAIL_REASONS`:
the reader stopped, out of memory, too big, an older or newer version, not supported, damaged, a
cut download, locked, other; web/src/platform/failures.ts decides which). The admin Overview shows
both, as "Converter" and "Files that failed".

Welcome credit: `GET /api/config` gives `welcomeCredit`, what the next new account starts with (0
when credit is off, when the admin's amount is 0, or when today's cap is used up), so the editor
can say it on the start screen and in the Agents panel. The cap is how many accounts a day (UTC)
get it: `GET` and `PUT /api/admin/welcome-limit` (`{ welcomeDailyLimit }`, a whole number from 0
to 100,000, 25 until set), beside the amount on the admin Settings tab. Grants are counted from
the ledger (`ai_ledger`, kind `grant`, ref `welcome`).

| | |
| --- | --- |
| `POST /visits` `{ event: "visit" \| "ping" \| "open" \| "check" \| "prompt" \| "signin" \| "site", device, entry?, referrer?, campaign?, format?, answer?, prompt?, step?, detail?, from? }` | anyone; 204, whatever happens |
| `GET /admin/overview?days=N` | admins; `AdminOverview` for the last N days (1 to 365) and the N before |
| `GET /admin/users?q=&filter=&sort=&offset=` | admins; `{ users: AdminUser[], total, page }`, 50 a page |
| `GET /admin/users.csv` | admins; every account as CSV |
| `GET /admin/users/:id` | admins; `AdminUserDetail`: the account, its credit history, days active |
| `POST /admin/ai-credit` `{ userId \| email, amount, note?, notify? }` | admins; gives (negative: takes back, not below nothing) credit; `{ balance }` |
| `POST /admin/users/:id/plus` `{ months }` | admins; Rodeo Plus for that many months more, or 0 to end it; refused for a plan paid through Stripe |
| `POST /admin/users/:id/sign-out` | admins; ends every session |
| `POST /admin/users/:id/suspend` `{ suspended }` | admins; a suspended account is signed out, can't sign in, and is treated as signed out |
| `DELETE /admin/users/:id` `{ email }` | admins; deletes the account as `DELETE /me` would, the email typed to confirm |
| `GET`, `PUT /admin/settings` `{ welcomeCredit }` | admins; the credit each new account starts with (0 to 50) |
| `GET /admin/live` | admins; `AdminLive`: visitors heard from in the last 3 minutes, the last hour, today, live sessions |
| `GET /admin/geo?days=N` | admins; `AdminGeo`: visitors by country and by city |
| `GET /admin/engagement?days=N` | admins; `AdminEngagement`: daily, weekly and monthly accounts, hours, visit lengths, the funnel, cohorts |
| `GET /admin/revenue?days=N` | admins; `AdminRevenue`: Rodeo Plus, credit by day and by model, renders, top spenders |
| `GET /admin/usage?days=N` | admins; `AdminUsage`: cloud drawings, the gallery, comments, merge requests, agents |
| `GET /admin/system` | admins; `AdminSystem`: version, memory, storage, what is set up, admins, and `mail` (`MailHealth`: when an email last went, when one last failed and why, how many failed in a row) |
| `POST /admin/system/mail-test` | admins; sends the admin a test email; `{ to, mail }`, or 422 with why it couldn't be sent |
| `GET /admin/log?offset=N` | admins; `{ entries, total }`: the steps admins took, newest first, 50 a page |

## The site's pages

Besides the editor, the server sends the site's own pages: the landing page (`/`, when `APP_URL`
gives the editor its own address), the user guide (`/guide`), the tutorials (`/learn`), the gallery
(`/gallery`), the converter and file viewers (`/convert`, `/viewer`) and the forum (`/forum`). Each
has a template in `web/` (`guide.html`, `learn.html`, `gallery.html`, `convert.html`, `forum.html`)
that the build turns into `web/dist/<name>.html`, and that the server fills in for each page it
sends.

**One header, one footer.** `web/src/site/chrome.ts` holds the header (the logo, the links Guide,
Tutorials, Gallery, Convert, Forum with the current one marked, the theme switch, "Open Rodeo", and
the links as a menu on a phone), the footer's row of links and the script that sets the theme before
the first paint. The build puts them into each template where it has the markers
`<!-- site:theme -->`, `<!-- site:nav <section> -->...<!-- /site:nav -->` (what lies between goes
into the header's end: the forum's search and account, the gallery's) and `<!-- site:foot -->`
(`siteChrome` in `web/vite.config.ts`). A link added in `chrome.ts` is added on every page; the
landing page keeps its own header, with the same links in the same order.
`web/src/site/site.css` styles them and holds what the pages share: the two faces, the landing
page's surface colours and the sizes of the site's type. Each page's own stylesheet imports it
first. `web/src/site/site.ts` is the theme switch (light or dark, kept in the browser as
`rodeo.site.theme`, the system's until one is chosen) and the phone menu.

**Templates on the server.** `server/src/template.ts` reads each template once and points the
header's "Open Rodeo" at this server's editor (`APP_URL`, else `PUBLIC_URL`). On a converter page in
another language that link reads in that language; the rest of the header is in English.

**Development.** With `WEB_DEV_URL` set, the server fetches the templates from the Vite dev server
on each request, so styles and scripts reload as they are edited; with `RODEO_SERVER` set, the Vite
dev server passes `/guide`, `/learn`, `/gallery`, `/convert`, `/viewer` and `/forum` on to the
Rodeo server, so the pages opened at the Vite address are the real ones. Without `RODEO_SERVER` the
dev server shows the bare templates, as before. `node scripts/site-chrome-test.ts` (in `server/`)
checks the header and footer on every page.

## Blog

The blog is at `/blog`. Each article is a markdown file in `docs/blog` (`BLOG_DIR` moves the folder),
with a front matter block: `title`, `date` (YYYY-MM-DD), `description`, and `draft: true` for an
article not yet published. A file whose front matter is wrong is left out, and the server logs why.
`server/src/blog.ts` renders the articles into `web/blog.html`.

- `GET /blog` lists the articles newest first; `GET /blog/<slug>` is an article; `GET /blog/feed.xml`
  is the Atom feed; `GET /sitemap-blog.xml` is listed in the sitemap index. `/blog/figures/<name>.svg`
  serves the SVG files in `docs/blog/figures`, which an article shows as `![text](figures/<name>.svg)`.
- Drafts are served only when `NODE_ENV` is not `production`. In production a draft is a 404 and is
  left out of the index, the feed and the sitemap.
- An article's markdown comments (`<!-- ... -->`) are removed before it is rendered, so sources can be
  written beside each paragraph.
- Links to other `.md` files are not blog links: `renderMarkdown` maps them to the guide or tutorials.
  Link to `/blog/<slug>` or to a web address instead.
- `node scripts/blog-test.ts` (in `server/`) checks the index, an article, drafts, the feed, the sitemap
  and the 404; `--server` runs it against real servers in development and production.

## Forum

The forum is at `/forum`: topics in fixed categories, replies in markdown, likes, pictures, files
(attached for everyone, or sent to the team only), and email to people following a topic. It uses the editor's accounts (`auth.ts`), so anyone signed in
can post, and a signed-out reader sees everything. The Rodeo team is the accounts in `ADMIN_EMAILS`.

**Files**

- `server/src/forum.ts`: the data and the API under `/api/forum/`. The routes and their answers
  are listed in `web/src/forum/protocol.ts`.
- `server/src/forumPages.ts`: writes every page's HTML on the server, so a signed-out reader sees
  the full text. Its class names and `data-` attributes are the contract with the page's script.
- `server/src/forumMail.ts`: the emails (below).
- `web/forum.html`: the template the server fills in; `web/src/forum/` holds the page's styles
  (`forum.css`) and script (`main.ts`); `web/src/forum/rules.ts` holds the categories and limits,
  shared by the server and the script.
- `server/scripts/forum-test.ts`: tests of the API and the pages against a real server;
  `server/scripts/forum-mail-test.ts`: tests for the emails, the unsubscribe links and the clean-up
  of files left in no post.

**Tables** (`SCHEMA_V15` and `SCHEMA_V16` in `server/src/db.ts`)

- `forum_topics`: one row per topic, with its category, title, address slug, the last post,
  reply count, and the flags pinned, locked and `solved_post_id` (the reply that answered it).
- `forum_posts`: every post, first post included, numbered by `seq` within its topic; `likes` is
  a count kept beside the rows in `forum_likes`.
- `forum_likes`: who liked which post, once each.
- `forum_watches`: who follows a topic, with the token for its unsubscribe link and `mailed_at`,
  the last time they were emailed about it.
- `forum_reports`: reports of a post, with `resolved_at` once the team has dealt with them.
- `forum_images`: the pictures added to posts (see Pictures).
- `forum_files`: the files added to posts (see Files in posts), with `private` for one sent to the
  team only, `told_at` (when the team was emailed of it) and `opened_at` (when one of the team first
  downloaded it). `forum_post_files`: which posts link to which files.

**Categories** are fixed in `web/src/forum/rules.ts`: adding one is adding a row there. Only the
team starts topics in `news` (Announcements); anyone signed in replies everywhere.

**Who can do what**

- Members start topics, reply, edit and delete their own posts, change the title and category of
  their own topics, like others' posts, report posts, and pick the answer to their own topic.
- A topic's first post deletes the topic with it. A member may not delete that post while the
  topic has replies; the team may.
- The team (`ADMIN_EMAILS`) can pin, lock, retitle, move, edit and delete anything, remove every
  post of one member (`DELETE /api/forum/members/:id/posts`), read and resolve the reports at
  `/forum/reports`, and see and delete the files members sent at `/forum/files`. Pinning, locking and any change the team makes to someone else's topic or post
  is written to the admin log.
- A locked topic takes no new posts and no edits from members.

**Limits** (each per account, per hour, unless stated; the team is not limited)

- Topics: 5. Posts: 30. Edits: 60. Likes: 300. Reports: 10. Previews: 240. Pictures: 30. Files: 20.
- Search: 40 per 5 minutes per address. Downloads of a file: 120 an hour per address.
- A topic's title is 4 to 120 characters; a post is up to 20,000 characters. A report's reason is
  3 to 500 characters.
- An account in its first day may put at most 2 links in a post.
- Pages show 30 topics and 40 posts each.

**Pictures** are sent to `POST /api/forum/images` as the picture's own bytes, with the type in
`Content-Type`: PNG, JPEG, WebP or GIF, up to 5 MB each. The first bytes must match the type. Each
picture is kept as a blob on disk, with a row in `forum_images`; its address is
`/forum/img/<id>.<ext>`, and it is served as a picture only, cached for a year. An account's
pictures together may take 200 MB (the team's are not counted).

**Files in posts.** The writing box's File button (and a file dropped or pasted into it) asks who
the file is for: **Attach a file** (anyone can download it) or **Send to Rodeo only** (only its
sender and the team can). Either way the file becomes a link in the post, shown as its name and
size, with a lock and "Rodeo team only" on one sent to the team.

- The bytes go to `POST /api/forum/files` (`?private=1` for the team only) with the name
  percent-encoded in `X-File-Name`: as the request's body, or for anything over 8 MB sent in parts
  first (`/api/uploads`, see uploads.ts) and named by `X-Upload-Id`, so a large file shows its
  progress and passes a proxy that caps one request. The answer has the link to write into the post.
- A file is up to 500 MB (`FILE_MAX_BYTES` in rules.ts); an account's files together may take 2 GB
  (the team's are not counted), and all of the forum's `FORUM_FILES_MAX` (20 GB by default), past
  which no more are taken. Programs and installers are refused by their extension (`FILE_REFUSED`).
- A file is downloaded from `/forum/file/<id>/<name>` (forumPages.ts; the rules are `fileFor` in
  forum.ts), always as a download (`application/octet-stream`, `Content-Disposition: attachment`,
  no sniffing, never cached). Who may have it: its sender always; everyone once a post links to it,
  unless it was sent to the team only, which is then its sender's and the team's. Anyone else gets
  a page saying so (403). A link to a team-only file in someone else's post opens nothing.
- A file that is in no post (its post was never sent, its link was taken out, or its post was
  deleted) is deleted a day after it was sent (`sweepForumFiles`, housekeeping). So a member takes
  a file back by taking its link out of the post or deleting the post; `DELETE /api/forum/files/:id`
  (its sender or the team) deletes it at once, and the post then shows it as removed.
- The team's page `/forum/files` lists the files that are in posts, newest first, with who sent
  each and the post it is in, a "Rodeo only" mark, and "New" until one of the team has downloaded
  it; the account menu shows how many are new.

**Emails** (`server/src/forumMail.ts`; a failure is logged and never fails the post)

- A reply goes to everyone watching its topic except its author and suspended accounts, at most
  200 at a time. Someone emailed about the topic in the last 15 minutes is skipped. Each email
  has that person's own unsubscribe link: `/forum/unwatch?t=<token>`, which removes the watch.
- A new topic and a report go to each address in `ADMIN_EMAILS`. A new topic is not sent to its
  own author.
- A file sent to the team only goes to each address in `ADMIN_EMAILS` (not to its own sender) with
  its address and its post's, once: in the new topic's email when it came with one, or in an email
  of its own when it came in a reply or an edit. The team signs in on the forum to open it.
- Watching starts when someone starts a topic or replies to it, or follows it with
  `PUT /api/forum/topics/:id/watch`; it stops with `DELETE` on the same address or the link.

**Sitemap.** `/sitemap-forum.xml` lists `/forum`, each category, and each topic (with its last
post's date). The site's own sitemap index includes it.

**Development**

- Start the Rodeo server with `WEB_DEV_URL` set to the Vite dev server's address, and the Vite dev
  server (`npm run dev` in `web/`) with `RODEO_SERVER` set to the Rodeo server's. The site is then
  opened at the Vite address: see "The site's pages" below.
- To fill a development database with a forum to look at, run from `server/`:
  `DATA_DIR=<a scratch folder> ADMIN_EMAILS=admin@rodeo.test node scripts/forum-seed.ts`. It makes
  three accounts (a member, a supporter, and a team member) and topics in each state the pages
  show, and refuses to run in production or on a database that already has topics. Sign in as one
  of them by setting the `ovx_session` cookie to `dev-alice`, `dev-bob` or `dev-admin`.

## Send a file

Send a file (`/send`) turns a dropped file into a link. Whoever opens the link gets the file in the editor (`/?send=<token>`, with `&look=<id>` for a Work Like look) or downloads the original bytes. Neither side needs an account. The send pages are written by `server/src/sendPages.ts` into `web/send.html`, as the forum's are; the page's script and the rules shared with the server are in `web/src/send/` (`rules.ts` has the extensions a send takes and the look chips). The editor's side is `web/src/app/sendOpen.ts`.

**Files**

- `server/src/send.ts`: the tables (`sends`, `send_opens`, SCHEMA_V17 in `db.ts`) and the routes under `/api/send`.
- `server/src/sendPages.ts`: `/send` and `/send/<token>`, noindex on a link page; a gone link answers 404 with a plain line.
- `server/scripts/send-test.ts`: a real server, run three times on one data folder (limits, the start-up sweep, `SEND=off`).
- `server/src/sendAdmin.ts`: the admin page's Sends tab (`web/src/admin/sends.ts`) and its routes; `server/scripts/send-admin-test.ts` runs them against a real server.

**Routes**

- `POST /api/send/uploads` `{name, size, purpose}`, then `PUT /api/send/uploads/:id?offset=n` for each part, `GET` for how much arrived, `DELETE` to drop one. `purpose` is `file`, `poster` or `logo`.
- `POST /api/send/uploads/:id/finish` `{poster?, logo?, password?, brandName?}` makes the send and answers `{send, manageKey}`. The manage key is shown once; only its hash is kept.
- `GET /api/send/mine` (signed in); `GET /api/send/:token` (the facts); `GET /api/send/:token/content` (the bytes, with `?kind=download` for a download; a password goes in the `X-Send-Password` header, never in the address); `GET /api/send/:token/poster` and `/logo`; `GET /api/send/:token/opens` (counts, and the receipts for the owner on Rodeo Plus); `POST /api/send/:token/report`; `DELETE /api/send/:token` with `X-Send-Key` or as the owner.
- Admin routes (admins only; a signed-out visitor gets 401, another signed-in person 403): `GET /api/admin/sends?filter=all|reported|hidden&limit=&offset=` answers the sends newest first (token, name, size, kind, created and expiry times, `from` guest or account with the account's `email`, opens, downloads, reports, hidden, password) with `count` for the filter and `totals` (kept, bytes, the `SEND_FILES_MAX` cap, reported, hidden). A reported send is any send with a report, hidden or not. `POST /api/admin/sends/:token/hide`, `POST /api/admin/sends/:token/unhide` (its reports go to 0) and `DELETE /api/admin/sends/:token` (the row and its files) each write a line to the admin log as `send.hide`, `send.unhide` or `send.delete`. None of these routes sends file bytes: a moderator opens the public link.
- The download answers `application/octet-stream` with `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff` and a sandboxed CSP. The bytes are never changed.

**Limits and settings** (`server/src/config.ts`, `sendFromEnv`)

| Variable | Meaning (default) |
| --- | --- |
| `SEND` | `off` turns sending off: the routes answer 404 and the page says it is closed (on) |
| `SEND_GUESTS` | `off` asks a guest to sign in (on) |
| `SEND_FILES_MAX` | what all kept sends may take on disk, past which new sends get a 507 (20 GB) |
| `SEND_GUEST_BYTES`, `SEND_GUEST_DAYS`, `SEND_GUEST_PER_DAY` | a guest's largest file, days kept, sends a day (100 MB, 7, 5) |
| `SEND_FREE_BYTES`, `SEND_FREE_DAYS`, `SEND_FREE_PER_DAY` | a free account's (250 MB, 30, 20) |
| `SEND_SUPPORTER_BYTES`, `SEND_SUPPORTER_DAYS`, `SEND_SUPPORTER_PER_DAY` | Rodeo Plus's (`MAX_UPLOAD_BYTES`, 365, 100) |

A guest is counted by a hash of its address and browser with a salt that changes each day (the same way `visits.ts` counts visitors), so one guest counts once a day and the salt is then forgotten.

- Tokens are 43 random characters, looked up as they are (there is no guessable part to time). Manage keys are compared in constant time, as hashes. A password is hashed with scrypt; five wrong tries lock a send for ten minutes (429 until then). Passwords are 6 to 200 characters, and are Rodeo Plus only.
- A logo is PNG, JPEG or WebP, 200 KB at most, and never SVG. A picture of a send is PNG, JPEG or WebP, 2 MB at most. Both are checked by their first bytes.
- The kinds a send takes are the converter's read list, held in `web/src/send/rules.ts` and checked against `web/src/convert/formats.ts` by `web/src/send/rules.check.ts`. A file is checked by its name's extension only; its bytes are not sniffed, and the editor's own reader decides whether it opens.
- Three reports hide a send and mail `ADMIN_EMAILS` (`server/src/mail.ts`). Nothing in the admin page unhides a send yet: an admin sets `hidden = 0` on the row.
- Housekeeping (`housekeeping.ts`) deletes sends past their days, with their files, and uploads not used for an hour. Deleting an account deletes its sends (`account.ts`).
- Counts for the admin page: `send:made`, `send:opened`, `send:downloaded`, `send:reported` (`counts.ts`).

## Live collaboration

`GET /api/collab/:fileId` upgrades to a WebSocket (members only; viewers and
reviewers receive changes and presence but cannot send changes). Messages are
JSON, typed `ClientMessage` / `ServerMessage` in protocol.ts.

- The client loads the head version (`GET content`, noting `X-Version-Id`), then
  sends `hello` with it and the protocol it speaks (`proto`, `COLLAB_PROTOCOL`).
  The server answers `welcome` with the changes made since that version (to apply
  in order) and who is there, or `reload` if the client should fetch the content
  again. A client older than the server's protocol is closed with 4003
  "outdated" (it stops retrying; its page must be reloaded), as it would apply a
  change of several runs wrongly.
- A change is the runs of the record list it replaced (`packages/vwx/src/splice.ts`): its
  first run, then `more`, each at the positions the runs before it left. An edit
  that adds a class at the top of the file and draws at its end goes as two
  small runs, not one span over the whole drawing. The client sends one change at
  a time (`op` with `base`, the last seq it applied) and waits for `ack`. The
  server rewrites a change made against an older seq past the ones since, run by
  run, or answers `reject` when a run of it touches the records of a run of one
  of them; the client then turns its change back. Every client applies the same
  changes in the same order, so all hold the same bytes.
- A lost connection (a deploy, a network change, a laptop asleep) is taken up again
  with `hello`. When a version is saved from the session the server tells
  everyone `saved` with it, and an editor that holds its changes (all do) names it
  in `hello` from then on, so it gets the changes since and carries on. Each
  change carries a `mark`, its maker's name for it, which the server keeps and
  sends back in `welcome`: an editor whose change was on its way finds by it
  whether the change arrived, and sends it again if not. The server takes a mark
  it already has once. An editor the room has moved past (someone else saved a
  version while it was away) gets `reload`: its unsent changes can't be fitted
  to the new version, so its copy is kept for File > Recover Drawings… first.
- A version that isn't the session's own replaces the drawing for everyone in it: one
  restored, a merged branch, or one saved from outside (`PUT content` with no
  `X-Collab-Seq`: an editor that isn't in the session, a script). It is refused with
  409 while the session has changes no version holds. Once it is saved everyone gets
  `reload` and opens it, on the layer and view they were on. It takes a seq of its
  own, so a save still on its way from the session as it was is older than the head
  and refused (409): it can't replace the new version, nor, as a big drawing's
  autosave, delete it. An editor saving while it is still joining waits for that
  (up to 10 s) and saves through the session, so its own save doesn't reload it.
- The editor notes which of the server's copies each open cloud drawing holds
  exactly (`resumeOf` in `features/collab/engine.ts`), to join again when its tab
  comes back to the front. A drawing edited outside a live session holds none,
  and stays out until it is opened again.
- A change of the name table (type 55: the names of classes, symbols, textures
  and named objects) goes as a run of its own. When the only records a client's
  change shares with one ordered before it are the name table, the client makes
  its change again on top of the other and sends it anew (the server refuses the
  first as usual): the table is merged entry by entry, a name index both took
  moves to a fresh one for the later change (its records renumbered), a class
  both added under one name becomes the earlier one, and another name both used
  gets " (2)" (`features/collab/rebase.ts`). The server needs nothing for it.
- Changes are kept in the database until a version holds them: the server sends
  `save-request` to one editor every 60 changes or 2 minutes (a drawing over
  100 MB: 15 minutes, however many changes); the editor saves (`PUT content`
  with `X-Collab-Seq` and `X-Autosave`) and sends `saved`. It asks again after
  30 s (a big drawing: 10 minutes) if no version has come; an editor still saving
  takes no notice. While the owner's plan has no room for a version (a save was
  refused, or adding one of that size and taking it back says so), the server
  sends editors `save-blocked` with why, once, and asks for no save until there
  is room.
- Presence (cursor, selection, 2D view, 3D camera and pointer) is relayed as is.
- Crit comments created over REST are pushed to the room as `comment`.
- Project Sharing: an owner or editor sends `checkout` with layer ids to take
  layers for their editing alone (those someone else holds stay theirs), and
  `release` to give them back (their own, or anyone's for the owner). The
  server keeps them in `collab_checkouts`, past the holder's connection, and
  sends everyone the whole list as `checkouts` after each change (and in
  `welcome`). Taking a member off the drawing releases theirs; deleting the
  drawing releases all. The editors keep to the list: while someone else holds
  a layer, a change touching it (its objects or its own settings) is refused
  before it is made or sent, naming the holder. The server can't tell which
  layer a change touches, so a change made in the moment before a checkout
  reaches an editor still goes through. In the editor: File > Project
  Sharing… lists every layer with its holder (Check Out, Release, Check Out
  All Free, Release All Mine), and the Layers list marks held layers with a
  lock and offers Check Out and Release on a layer's right-click menu.

## Google Drive and OneDrive

Opening and saving drawings in the user's own Google Drive and OneDrive, from
File > Open from… and Save to…, and from the welcome screen. No openvwx account
is needed and the drawing never passes through the server: the browser talks to
the drive directly. A provider's buttons and menu rows appear only when the
server offers it (`drives` in `GET /api/config`), so leave a provider's
variables unset to hide it. The editor asks for `drive.file` (Google) and
`Files.ReadWrite` (OneDrive) only, which reach the files the person picks and
the ones the app creates (Google) or any file they can see (OneDrive).

### Google Drive

1. In the [Google Cloud console](https://console.cloud.google.com/), create a
   project (or pick one). Its **project number** is the App ID.
2. APIs & Services > Library: enable the **Google Drive API** and the
   **Google Picker API**.
3. APIs & Services > OAuth consent screen: fill it in for the app.
4. APIs & Services > Credentials > Create credentials > **OAuth client ID**,
   application type **Web application**. Under **Authorised JavaScript
   origins** add `PUBLIC_URL` (for example `https://openvwx.app`), and
   `http://localhost:5173` while developing. No redirect URI is needed: the
   token comes from a Google sign-in window.
5. Create credentials > **API key**, restricted to the **Google Picker API**.
6. Set the variables (see Environment):
   - `DRIVE_GOOGLE_CLIENT_ID`: the OAuth client ID
   - `DRIVE_GOOGLE_API_KEY`: the API key
   - `DRIVE_GOOGLE_APP_ID`: the project number

Google's Save to… creates the new drawing in the person's My Drive.

### OneDrive (Microsoft Entra)

1. In the [Microsoft Entra admin center](https://entra.microsoft.com/), go to
   App registrations > New registration.
   - **Supported account types**: *Accounts in any organizational directory
     and personal Microsoft accounts*.
   - **Redirect URI**: platform **Single-page application (SPA)**, URI
     `PUBLIC_URL/` with the trailing slash. Add `http://localhost:5173/` too
     while developing.
2. API permissions > Add a permission > Microsoft Graph > **Delegated** >
   `Files.ReadWrite`. Grant admin consent only if an organisation's policy
   asks for it.
3. Overview: copy the **Application (client) ID**.
4. Set `DRIVE_MICROSOFT_CLIENT_ID` to it.

Sign-in opens a Microsoft window the first time (and when the token cannot be
renewed silently). Pop-ups must be allowed for the site.

### Environment

| Variable | Meaning |
| --- | --- |
| `DRIVE_GOOGLE_CLIENT_ID` | Google OAuth client ID (Web application) for Google Drive |
| `DRIVE_GOOGLE_API_KEY` | Google API key, restricted to the Picker API |
| `DRIVE_GOOGLE_APP_ID` | Google Cloud project number |
| `DRIVE_MICROSOFT_CLIENT_ID` | Entra application (client) ID for OneDrive |

The editor gets these from `GET /api/config` (`drives.google`,
`drives.microsoft`); the code is in `web/src/features/drives/`.
