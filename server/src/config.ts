// Server configuration from the environment (docs/PLATFORM.md, "Environment").

import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { CarbonAd, Funding, FundingLink, Limits } from "../../web/src/platform/protocol.ts";
import { env, envBool, envBytes, envInt, envList, envNumber } from "./env.ts";
import { GB, MB } from "./util.ts";

export type Provider = "google" | "microsoft" | "github";

export interface OAuthApp {
  readonly clientId: string;
  readonly clientSecret: string;
}

export interface StripeConfig {
  readonly secretKey: string;
  readonly webhookSecret: string;
  readonly monthly: string | null;
  readonly yearly: string | null;
}

const production = env("NODE_ENV") === "production";
const port = envInt("PORT", 8080);
const publicUrl = (env("PUBLIC_URL") ?? `http://localhost:${port}`).replace(/\/+$/, "");

/**
 * APP_URL: the editor's own address when the site (PUBLIC_URL) and the editor have different ones,
 * e.g. https://app.rodeo.build beside https://rodeo.build. Unset, or the same origin as PUBLIC_URL,
 * the editor is at the site's root as before. The address has no path.
 */
function appUrlFromEnv(): string | null {
  const raw = env("APP_URL");
  if (!raw) return null;
  const v = raw.replace(/\/+$/, "");
  if (!/^https?:\/\/[^/?#\s@]+$/.test(v)) throw new Error("APP_URL must be an http or https address with no path, such as https://app.rodeo.build");
  let url: URL;
  try {
    url = new URL(v);
  } catch {
    throw new Error("APP_URL must be an http or https address with no path, such as https://app.rodeo.build");
  }
  if (url.origin === new URL(publicUrl).origin) return null;
  return v;
}
const appUrl = appUrlFromEnv();
/** the site's and the editor's host names, lower case, without a port (URL lower-cases them) */
const siteHost = new URL(publicUrl).hostname;
const appHost = appUrl ? new URL(appUrl).hostname : null;
/**
 * The domain the sign-in cookies are set for, so the one session reaches both hosts: the site's host.
 * Null with no APP_URL, and on a localhost site, where browsers refuse a cookie Domain at all.
 */
let cookieDomain: string | null = null;
if (appHost && siteHost !== "localhost") {
  if (!appHost.endsWith(`.${siteHost}`)) throw new Error("APP_URL must be a subdomain of PUBLIC_URL's host, so the sign-in cookie reaches both");
  cookieDomain = siteHost;
}
const dataDir = resolve(env("DATA_DIR") ?? "/data");
const smtpUrl = env("SMTP_URL") ?? null;

/**
 * The address and six-digit code the app stores' reviewers sign in with (STORE_REVIEW_EMAIL, STORE_REVIEW_CODE):
 * they cannot read a mailbox, so a code asked for this address is this one and no mail is sent. Null unless
 * both are set and well formed.
 */
function storeReviewFromEnv(): { readonly email: string; readonly code: string } | null {
  const email = env("STORE_REVIEW_EMAIL")?.trim().toLowerCase() ?? "";
  const code = (env("STORE_REVIEW_CODE") ?? "").replace(/\s+/g, "");
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) && /^\d{6}$/.test(code) ? { email, code } : null;
}

/** Cloudflare Email Sending's HTTPS API, used instead of SMTP_URL when set (Hetzner Cloud blocks outgoing 465 and 25). */
export interface MailApi {
  readonly accountId: string;
  readonly token: string;
}
const cfAccount = env("CLOUDFLARE_ACCOUNT_ID");
const cfMailToken = env("CLOUDFLARE_EMAIL_TOKEN");
const mailApi: MailApi | null = cfAccount && cfMailToken ? { accountId: cfAccount, token: cfMailToken } : null;
/** Cloudflare's API root; MAIL_API_BASE moves it for the tests (ignored in production). */
const CLOUDFLARE_API = "https://api.cloudflare.com/client/v4";
const mailApiBase = !production && env("MAIL_API_BASE") ? env("MAIL_API_BASE")!.replace(/\/+$/, "") : CLOUDFLARE_API;
/** The admin Mail tab's inbound endpoint secret: Cloudflare's Worker sends it as a bearer token. Null: receiving is off. */
const mailInboundSecret = env("MAIL_INBOUND_SECRET") ?? null;

function pair(idName: string, secretName: string): OAuthApp | null {
  const clientId = env(idName);
  const clientSecret = env(secretName);
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

const oauth: Partial<Record<Provider, OAuthApp>> = {};
const google = pair("GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET");
const microsoft = pair("MICROSOFT_CLIENT_ID", "MICROSOFT_CLIENT_SECRET");
const github = pair("GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET");
if (google) oauth.google = google;
if (microsoft) oauth.microsoft = microsoft;
if (github) oauth.github = github;

const stripeKey = env("STRIPE_SECRET_KEY");
const stripeHookSecret = env("STRIPE_WEBHOOK_SECRET");
const priceMonthly = env("STRIPE_PRICE_MONTHLY") ?? null;
const priceYearly = env("STRIPE_PRICE_YEARLY") ?? null;
const stripe: StripeConfig | null =
  stripeKey && stripeHookSecret && (priceMonthly || priceYearly)
    ? { secretKey: stripeKey, webhookSecret: stripeHookSecret, monthly: priceMonthly, yearly: priceYearly }
    : null;

const gClient = env("DRIVE_GOOGLE_CLIENT_ID");
const gKey = env("DRIVE_GOOGLE_API_KEY");
const gApp = env("DRIVE_GOOGLE_APP_ID");
const msDrive = env("DRIVE_MICROSOFT_CLIENT_ID");

/** The start hub's Carbon ad: the serve and placement codes Carbon gives the site (both, or none). */
function carbonFromEnv(): CarbonAd | null {
  const serve = env("CARBON_SERVE");
  const placement = env("CARBON_PLACEMENT");
  if (!serve || !placement) return null;
  const code = /^[A-Za-z0-9_.-]{1,64}$/;
  if (!code.test(serve) || !code.test(placement)) throw new Error("CARBON_SERVE and CARBON_PLACEMENT must be Carbon's codes (letters, digits, _ . -)");
  return { serve, placement };
}

/** Where sponsor enquiries go (SPONSOR_CONTACT): an email address or a web address; an admin's setting comes first. */
function sponsorContactFromEnv(): string | null {
  const contact = env("SPONSOR_CONTACT");
  if (!contact) return null;
  if (!isContact(contact)) throw new Error("SPONSOR_CONTACT must be an email address or a web address (http or https)");
  return contact;
}

/** An email address, or a web address. */
export function isContact(v: string): boolean {
  return v.length <= 200 && (/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(v) || /^https?:\/\/\S+$/.test(v));
}

/** Who may use the server's model key: anyone signed in, Rodeo Plus supporters, or ADMIN_EMAILS alone. */
export type AiAccess = "all" | "supporters" | "admins";

/**
 * Pay as you go: users buy credit (Stripe Checkout) and each model request or cloud render takes
 * from it what the provider charged for it (OpenRouter says, in dollars; a render's GPU seconds at
 * RenderConfig.usdPerHour), turned into the currency, plus a margin for card fees and running costs.
 */
export interface AiCredit {
  /** what credit is sold and kept in (Stripe's lower-case code), a currency with pence or cents */
  readonly currency: string;
  /** one US dollar in that currency */
  readonly usdRate: number;
  /** what a request costs the user against what the provider charged: 1.3 is 30% more */
  readonly markup: number;
  /** the same for Rodeo Plus members */
  readonly plusMarkup: number;
  /** the amounts a top-up may be */
  readonly topups: readonly number[];
  /** the credit a request needs to start, held from the balance while it runs */
  readonly hold: number;
}

/**
 * The Agents panel's models, reached through one OpenAI-compatible endpoint (OpenRouter by default),
 * or straight at Anthropic (anthropic.ts) when ANTHROPIC_API_KEY is set. Models are named as
 * OpenRouter names them either way ("anthropic/claude-opus-5.6").
 */
export interface AiConfig {
  readonly provider: "openai" | "anthropic";
  /** the OpenAI-compatible endpoint; not used for Anthropic */
  readonly baseUrl: string;
  readonly apiKey: string;
  /** the model that plans and talks to the user */
  readonly planner: string;
  /** the model its subagents run on */
  readonly worker: string;
  /** the models a request may name; the planner and worker are always among them */
  readonly models: readonly string[];
  readonly access: AiAccess;
  /** model requests each user may make in an hour, and in a day */
  readonly perHour: number;
  readonly perDay: number;
  /** null when the agents are free to use, within the request limits (AI_CREDIT=off) */
  readonly credit: AiCredit | null;
}

/**
 * Cloud renders (render.ts): Render Image's jobs run on a GPU at Modal (cloudrender/worker.py),
 * which RENDER_URL and RENDER_SECRET reach. Each is charged from the credit for the seconds it ran.
 */
export interface RenderConfig {
  /** the worker's endpoint (modal deploy prints it) */
  readonly url: string;
  readonly secret: string;
  /** the GPU a job runs on, as Modal names it */
  readonly gpu: string;
  /** what an hour of it costs at Modal, with the CPU and memory beside it, US dollars */
  readonly usdPerHour: number;
  /** seconds of a container's start Modal bills before the worker's clock starts */
  readonly startupSeconds: number;
  /** the longest a job may run, minutes */
  readonly maxMinutes: number;
  /** jobs one user may have running at once */
  readonly perUser: number;
  /** days the pictures are kept */
  readonly keepDays: number;
}

/**
 * Voice commands' speech to text (voice.ts), for browsers with no speech recognition of their own:
 * an audio model at the agents' OpenAI-compatible endpoint (OpenRouter), with the same key. Not
 * offered with only ANTHROPIC_API_KEY: Anthropic's models don't take audio.
 */
export interface VoiceConfig {
  readonly baseUrl: string;
  readonly apiKey: string;
  /** the model that writes down what was said */
  readonly model: string;
  /** "chat": an audio-capable chat model, given a prompt and the drawing's names; "transcriptions": OpenRouter's speech-to-text endpoint (Whisper and the like), without them */
  readonly api: "chat" | "transcriptions";
  /** the chat model's reasoning effort ("" sends none) */
  readonly effort: string;
  /** recordings each user may send in an hour, and in a day */
  readonly perHour: number;
  readonly perDay: number;
}

/**
 * AI renders (image.ts): an image model paints a picture of the model, rendered in the editor, as a
 * finished render. Offered with an OpenRouter-style key unless AI_IMAGES=off.
 */
export interface ImageConfig {
  readonly baseUrl: string;
  readonly apiKey: string;
  /** the model that paints Render Image's AI pictures */
  readonly model: string;
  /** the quicker model the 3D view's AI mode paints with */
  readonly liveModel: string;
  /** about what a picture costs at the provider, dollars: the estimate the editor shows before it asks */
  readonly usdPerPicture: number;
  /** pictures each user may ask for in an hour, and in a day */
  readonly perHour: number;
  readonly perDay: number;
}

/** Modal's price of an hour of each GPU, US dollars (modal.com/pricing, October 2026) */
const GPU_USD_PER_HOUR: Readonly<Record<string, number>> = {
  T4: 0.59,
  L4: 0.8,
  A10: 1.1,
  L40S: 1.95,
  A100: 2.1,
  "A100-80GB": 2.5,
  H100: 3.95,
};
/** the worker's 2 CPU cores and 8 GiB beside the GPU, an hour */
const WORKER_USD_PER_HOUR = 2 * 0.0472 + 8 * 0.008;

/** a positive number from the environment, or the fallback */
function positive(name: string, fallback: number): number {
  const v = envNumber(name);
  return v !== undefined && v > 0 ? v : fallback;
}

function aiFromEnv(): AiConfig | null {
  const apiKey = aiKey;
  if (!apiKey) return null;
  const provider = apiKey === anthropicKey ? "anthropic" : "openai";
  const planner = env("AI_PLANNER_MODEL") ?? "anthropic/claude-opus-5.6";
  const worker = env("AI_WORKER_MODEL") ?? "anthropic/claude-haiku-5.5";
  const access = env("AI_ACCESS");
  const extra = envList("AI_MODELS");
  return {
    provider,
    baseUrl: (env("AI_BASE_URL") ?? "https://openrouter.ai/api/v1").replace(/\/+$/, ""),
    apiKey,
    planner,
    worker,
    // a cheaper planner to choose, unless the list is set
    models: [...new Set([planner, worker, ...(extra.length ? extra : ["anthropic/claude-sonnet-5.6"])])],
    access: access === "supporters" || access === "admins" ? access : "all",
    perHour: envInt("AI_REQUESTS_PER_HOUR", 300),
    perDay: envInt("AI_REQUESTS_PER_DAY", 2000),
    credit,
  };
}

function renderFromEnv(): RenderConfig | null {
  const url = env("RENDER_URL");
  const secret = env("RENDER_SECRET");
  if (!url || !secret) return null;
  const gpu = env("RENDER_GPU") ?? "L40S";
  return {
    url: url.replace(/\/+$/, ""),
    secret,
    gpu,
    usdPerHour: positive("RENDER_USD_PER_HOUR", (GPU_USD_PER_HOUR[gpu] ?? GPU_USD_PER_HOUR.L40S) + WORKER_USD_PER_HOUR),
    startupSeconds: positive("RENDER_STARTUP_SECONDS", 15),
    maxMinutes: positive("RENDER_MAX_MINUTES", 60),
    perUser: envInt("RENDER_JOBS_PER_USER", 2),
    keepDays: positive("RENDER_KEEP_DAYS", 7),
  };
}

const render = renderFromEnv();
const anthropicKey = env("ANTHROPIC_API_KEY");
const openAiKey = env("AI_API_KEY") ?? env("OPENROUTER_API_KEY");
/** Anthropic's key when it's set, unless AI_PROVIDER=openrouter keeps the agents on the other */
const aiKey = anthropicKey && (env("AI_PROVIDER") !== "openrouter" || !openAiKey) ? anthropicKey : openAiKey;

/** The credit, when the agents or cloud renders are set up and AI_CREDIT is not off. */
function creditFromEnv(): AiCredit | null {
  if ((!aiKey && !render) || !envBool("AI_CREDIT", true)) return null;
  const markup = positive("AI_MARKUP", 1.3);
  const topups = envList("AI_TOPUPS")
    .map(Number)
    .filter((n) => Number.isFinite(n) && n >= 1);
  return {
    currency: (env("AI_CURRENCY") ?? "gbp").toLowerCase(),
    usdRate: positive("AI_USD_RATE", 0.8),
    markup,
    plusMarkup: positive("AI_MARKUP_PLUS", Math.min(markup, 1.15)),
    topups: topups.length ? [...new Set(topups)].sort((a, b) => a - b) : [5, 10, 20],
    hold: positive("AI_HOLD", 0.25),
  };
}

const credit = creditFromEnv();

/**
 * Rodeo Plus's monthly AI and render credit, in the credit's currency (plusCredit.ts). It is 0, off,
 * unless PLUS_CREDIT_MONTHLY is set, and also when billing or the credit is not set up.
 */
const plusCredit = stripe && credit ? Math.max(0, envNumber("PLUS_CREDIT_MONTHLY") ?? 0) : 0;

/** Speech to text for voice commands: on with an OpenRouter-style key unless VOICE_TRANSCRIBE=off. */
function voiceFromEnv(): VoiceConfig | null {
  if (!openAiKey || !envBool("VOICE_TRANSCRIBE", true)) return null;
  const api = env("VOICE_API") === "transcriptions" ? "transcriptions" : "chat";
  const effort = env("VOICE_EFFORT") ?? "none";
  return {
    baseUrl: (env("AI_BASE_URL") ?? "https://openrouter.ai/api/v1").replace(/\/+$/, ""),
    apiKey: openAiKey,
    model: env("VOICE_MODEL") ?? (api === "transcriptions" ? "openai/whisper-large-v3-turbo" : "google/gemini-3.1-flash-lite"),
    api,
    effort: effort === "off" ? "" : effort,
    perHour: envInt("VOICE_REQUESTS_PER_HOUR", 120),
    perDay: envInt("VOICE_REQUESTS_PER_DAY", 600),
  };
}

const voice = voiceFromEnv();

/** AI renders: on with an OpenRouter-style key unless AI_IMAGES=off. */
function imageFromEnv(): ImageConfig | null {
  if (!openAiKey || !envBool("AI_IMAGES", true)) return null;
  return {
    baseUrl: (env("AI_BASE_URL") ?? "https://openrouter.ai/api/v1").replace(/\/+$/, ""),
    apiKey: openAiKey,
    model: env("AI_IMAGE_MODEL") ?? "google/gemini-nano-banana-2.1",
    liveModel: env("AI_IMAGE_LIVE_MODEL") ?? "google/gemini-3.1-flash-lite-image",
    usdPerPicture: positive("AI_IMAGE_USD", 0.04),
    perHour: envInt("AI_IMAGES_PER_HOUR", 120),
    perDay: envInt("AI_IMAGES_PER_DAY", 400),
  };
}

const image = imageFromEnv();

const free: Limits = {
  files: envInt("FREE_FILES", 5),
  bytes: envBytes("FREE_BYTES", 250 * MB),
  versions: envInt("FREE_VERSIONS", 10),
  // share links and embeds are how drawings travel, so they are free (FREE_SHARE_LINKS=0 makes them Plus only)
  shareLinks: envBool("FREE_SHARE_LINKS", true),
};

const supporter: Limits = {
  files: envInt("SUPPORTER_FILES", 0),
  bytes: envBytes("SUPPORTER_BYTES", 20 * GB),
  versions: envInt("SUPPORTER_VERSIONS", 0),
  shareLinks: true,
};

function fundingFromEnv(): Funding | null {
  const links: FundingLink[] = [];
  for (const item of envList("FUNDING_LINKS")) {
    const bar = item.indexOf("|");
    if (bar < 0) continue;
    const label = item.slice(0, bar).trim();
    const url = item.slice(bar + 1).trim();
    if (label && /^https?:\/\//.test(url)) links.push({ label, url });
  }
  if (links.length === 0) return null;
  return { currency: env("FUNDING_CURRENCY") ?? "GBP", links };
}

/**
 * The domains mail can be sent from and received at (MAIL_DOMAINS, lower case). Defaults to the host
 * of PUBLIC_URL, so a development server takes "localhost".
 */
function mailDomainsFromEnv(): string[] {
  const listed = envList("MAIL_DOMAINS").map((d) => d.toLowerCase());
  if (listed.length > 0) return [...new Set(listed)];
  return [new URL(publicUrl).hostname.toLowerCase()];
}

/** What one kind of sender may send (send.ts): the largest file, how long it is kept, and sends a day. */
export interface SendTier {
  readonly bytes: number;
  readonly days: number;
  readonly perDay: number;
}

/**
 * Send a file (send.ts). SEND=off turns it off; SEND_GUESTS=off asks for a sign-in. A signed-in
 * sender on Rodeo Plus is kept to the server's own upload limit (MAX_UPLOAD_BYTES). SEND_FILES_MAX
 * caps what all sends may take on disk.
 */
function sendFromEnv(): { on: boolean; guests: boolean; filesMax: number; guest: SendTier; free: SendTier; supporter: SendTier } {
  return {
    on: envBool("SEND", true),
    guests: envBool("SEND_GUESTS", true),
    filesMax: envBytes("SEND_FILES_MAX", 20 * GB),
    guest: { bytes: envBytes("SEND_GUEST_BYTES", 100 * MB), days: envInt("SEND_GUEST_DAYS", 7), perDay: envInt("SEND_GUEST_PER_DAY", 5) },
    free: { bytes: envBytes("SEND_FREE_BYTES", 250 * MB), days: envInt("SEND_FREE_DAYS", 30), perDay: envInt("SEND_FREE_PER_DAY", 20) },
    supporter: { bytes: envBytes("SEND_SUPPORTER_BYTES", envBytes("MAX_UPLOAD_BYTES", GB)), days: envInt("SEND_SUPPORTER_DAYS", 365), perDay: envInt("SEND_SUPPORTER_PER_DAY", 100) },
  };
}

const version = (JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }).version;

export const config = {
  version,
  production,
  port,
  publicUrl,
  /** the editor's own address when it is not the site's (APP_URL), else null: the editor is then at the site's root */
  appUrl,
  /** the site's host name (PUBLIC_URL's), and the editor's (APP_URL's, null when it is not set) */
  siteHost,
  appHost,
  /** the Domain sign-in cookies are set for (the site's host when APP_URL is a subdomain of it), else null: host-only cookies */
  cookieDomain,
  /** cookies get the Secure flag when the site is served over https */
  secureCookies: publicUrl.startsWith("https://"),
  dataDir,
  dbPath: join(dataDir, "openvwx.db"),
  blobsDir: join(dataDir, "blobs"),
  tmpDir: join(dataDir, "tmp"),
  /** the built editor (web/dist) */
  webDist: resolve(env("WEB_DIST") ?? resolve(import.meta.dirname, "../../web/dist")),
  corsOrigins: envList("CORS_ORIGINS").map((o) => o.replace(/\/+$/, "")),
  /**
   * the origins of Rodeo's native apps, which load the editor from their own addresses (tauri://localhost
   * on macOS, iOS and Linux, http or https://tauri.localhost on Windows and Android). They get CORS
   * without credentials: they hold a bearer token, never the cookie. APP_ORIGINS replaces the list.
   */
  appOrigins: (envList("APP_ORIGINS").length ? envList("APP_ORIGINS") : ["tauri://localhost", "http://tauri.localhost", "https://tauri.localhost"]).map((o) =>
    o.replace(/\/+$/, ""),
  ),
  /**
   * the header a proxy in front puts the visitor's address in (cf-connecting-ip behind
   * Cloudflare); without it the last X-Forwarded-For hop is used, which behind Cloudflare is
   * an edge server many visitors share
   */
  clientIpHeader: env("CLIENT_IP_HEADER")?.toLowerCase() ?? null,
  /** old or alternative hostnames (an earlier domain, www.) whose requests move to PUBLIC_URL */
  redirectHosts: new Set(envList("REDIRECT_HOSTS").map((h) => h.toLowerCase())),
  admins: new Set(envList("ADMIN_EMAILS").map((e) => e.toLowerCase())),
  smtpUrl,
  mailApi,
  mailApiBase,
  mailInboundSecret,
  mailDomains: mailDomainsFromEnv(),
  mailFrom: env("MAIL_FROM") ?? "Rodeo <noreply@localhost>",
  /** email sign-in is offered when mail can be sent (the API or SMTP), or in development (the links go to the log) */
  emailAuth: mailApi !== null || smtpUrl !== null || !production,
  /** the app stores' reviewers' sign-in: a fixed code for one address, no mail sent (null when not set) */
  storeReview: storeReviewFromEnv(),
  oauth,
  stripe,
  drives: {
    google: gClient && gKey && gApp ? { clientId: gClient, apiKey: gKey, appId: gApp } : null,
    microsoft: msDrive ? { clientId: msDrive } : null,
  },
  carbon: carbonFromEnv(),
  sponsorContact: sponsorContactFromEnv(),
  limits: { free, supporter },
  labels: {
    monthly: env("SUPPORTER_MONTHLY_LABEL") ?? "£2/month",
    yearly: env("SUPPORTER_YEARLY_LABEL") ?? "£15/year",
  },
  maxUploadBytes: envBytes("MAX_UPLOAD_BYTES", GB),
  /** Send a file (send.ts): what each kind of sender may send, and the limits */
  send: sendFromEnv(),
  /** what the files and screenshots sent with feedback may take on disk in all; past it, reports go without them */
  feedbackFilesMax: envBytes("FEEDBACK_FILES_MAX", 10 * GB),
  /** what the files attached to forum posts may take on disk in all; past it, no more are taken */
  forumFilesMax: envBytes("FORUM_FILES_MAX", 20 * GB),
  /** a bearer token that may read and clear error reports without an admin's sign-in (scripts) */
  reportsToken: env("REPORTS_TOKEN") ?? null,
  fundingEnv: fundingFromEnv(),
  ai: aiFromEnv(),
  /** voice commands' speech to text (null: not offered; Firefox can't use voice) */
  voice,
  /** AI renders (null: not offered) */
  image,
  /** the credit the agents and cloud renders take from (null: they are free, or neither is set up) */
  credit,
  /** what Rodeo Plus members are given each month, in the credit's currency (0: off) */
  plusCredit,
  render,
};
