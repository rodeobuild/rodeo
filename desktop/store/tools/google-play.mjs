// Puts the Google Play listing into Play Console from this folder, and uploads a bundle: the text of
// listing/google-play.md, the icon, the feature graphic and the pictures of out/play-*.
// The app must exist in Play Console (it is made there, by hand), and the service account must be allowed to
// edit it (Users and permissions).
//
//   GOOGLE_PLAY_SERVICE_ACCOUNT=/path/key.json node tools/google-play.mjs <status | listing | bundle <file.aab> [track] [draft|completed]>
//
// `bundle` puts the file on a track (default: internal, as a draft). Nothing here sends anything to review.
import { createSign } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PACKAGE = process.env.PACKAGE ?? "build.rodeo.app";
const LANGUAGE = process.env.LANGUAGE_CODE ?? "en-GB";
const API = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PACKAGE}`;
const UP = `https://androidpublisher.googleapis.com/upload/androidpublisher/v3/applications/${PACKAGE}`;

if (!process.env.GOOGLE_PLAY_SERVICE_ACCOUNT) {
  console.error("Set GOOGLE_PLAY_SERVICE_ACCOUNT to the service account's key file.");
  process.exit(1);
}
const account = JSON.parse(readFileSync(process.env.GOOGLE_PLAY_SERVICE_ACCOUNT, "utf8"));

let bearer = "";
async function token() {
  if (bearer) return bearer;
  const now = Math.floor(Date.now() / 1000);
  const b64 = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iss: account.client_email, scope: "https://www.googleapis.com/auth/androidpublisher", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3000 })}`;
  const assertion = `${unsigned}.${createSign("RSA-SHA256").update(unsigned).sign(account.private_key).toString("base64url")}`;
  const res = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }) });
  const json = await res.json();
  if (!res.ok) throw new Error(`token → ${res.status} ${json.error_description ?? json.error ?? ""}`);
  bearer = json.access_token;
  return bearer;
}

async function call(method, url, body, type = "application/json") {
  const res = await fetch(url, { method, headers: { authorization: `Bearer ${await token()}`, ...(body === undefined ? {} : { "content-type": type }) }, body: body === undefined ? undefined : type === "application/json" ? JSON.stringify(body) : body });
  const text = await res.text();
  const json = text ? JSON.parse(text) : {};
  if (!res.ok) throw new Error(`${method} ${url.replace(API, "").replace(UP, "upload:")} → ${res.status} ${json.error?.message ?? text.slice(0, 200)}`);
  return json;
}

/** The fields of a listing page: "## Title (30)" and the text under it. */
function fields(file) {
  const out = {};
  for (const part of readFileSync(join(ROOT, "listing", file), "utf8").split(/^## /m).slice(1)) {
    const head = part.slice(0, part.indexOf("\n"));
    out[head.replace(/\s*\(.*$/, "").trim()] = part.slice(head.length).trim();
  }
  return out;
}

const edit = async () => (await call("POST", `${API}/edits`, {})).id;

async function status() {
  const id = await edit();
  for (const t of (await call("GET", `${API}/edits/${id}/tracks`)).tracks ?? []) {
    console.log(`${t.track}: ${(t.releases ?? []).map((r) => `${r.name ?? "?"} [${(r.versionCodes ?? []).join(",")}] ${r.status}`).join("; ") || "nothing"}`);
  }
  const l = await call("GET", `${API}/edits/${id}/listings`).catch(() => ({}));
  for (const x of l.listings ?? []) console.log(`${x.language}: "${x.title}" / "${x.shortDescription}"`);
  await call("DELETE", `${API}/edits/${id}`);
}

async function listing() {
  const f = fields("google-play.md");
  const id = await edit();
  await call("PUT", `${API}/edits/${id}/listings/${LANGUAGE}`, { language: LANGUAGE, title: f.Title, shortDescription: f["Short description"], fullDescription: f["Full description"] });
  console.log("title and descriptions");
  const IMAGES = [
    ["icon", ["play-icon-512.png"]],
    ["featureGraphic", ["play-feature.png"]],
    ["phoneScreenshots", "play-phone"],
    ["sevenInchScreenshots", "play-tablet7"],
    ["tenInchScreenshots", "play-tablet10"],
  ];
  for (const [kind, from] of IMAGES) {
    const files = Array.isArray(from) ? from.map((n) => join(ROOT, "out", n)) : readdirSync(join(ROOT, "out", from)).filter((n) => n.endsWith(".png")).sort().map((n) => join(ROOT, "out", from, n));
    await call("DELETE", `${API}/edits/${id}/listings/${LANGUAGE}/${kind}`);
    for (const file of files) await call("POST", `${UP}/edits/${id}/listings/${LANGUAGE}/${kind}?uploadType=media`, readFileSync(file), "image/png");
    console.log(`${kind}: ${files.length}`);
  }
  await call("POST", `${API}/edits/${id}:commit`);
  console.log("saved");
}

async function bundle(file, track = "internal", state = "draft") {
  if (!file) throw new Error("bundle <file.aab> [track] [draft|completed]");
  const id = await edit();
  const up = await call("POST", `${UP}/edits/${id}/bundles?uploadType=media`, readFileSync(file), "application/octet-stream");
  console.log(`uploaded version code ${up.versionCode}`);
  await call("PUT", `${API}/edits/${id}/tracks/${track}`, { track, releases: [{ name: process.env.VERSION_NAME ?? String(up.versionCode), versionCodes: [String(up.versionCode)], status: state }] });
  await call("POST", `${API}/edits/${id}:commit`);
  console.log(`on ${track} as ${state}`);
}

const [want = "status", ...rest] = process.argv.slice(2);
const steps = { status, listing, bundle };
if (!steps[want]) {
  console.error(`no step ${want}: status, listing or bundle`);
  process.exit(1);
}
await steps[want](...rest);
