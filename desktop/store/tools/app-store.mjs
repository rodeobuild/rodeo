// Puts the App Store listing into App Store Connect from this folder: the text of listing/app-store.md, the
// pictures of out/ios-phone and out/ios-ipad, the categories, and the reviewers' notes of listing/review-notes.md.
// The app's record must exist (App Store Connect makes it, with the name and the bundle id).
//
//   ASC_KEY_ID=… ASC_ISSUER_ID=… node tools/app-store.mjs <status | text | pictures | review | build | all>
//
// The key is ~/.appstoreconnect/private_keys/AuthKey_<ASC_KEY_ID>.p8. `review` reads the reviewers' address and
// code from STORE_REVIEW_ENV (default ~/.config/rodeo/store-review.env: STORE_REVIEW_EMAIL, STORE_REVIEW_CODE)
// and the contact from REVIEW_CONTACT ("First Last, +44…, name@example.com"). Nothing here sends the version
// to review.
import { createHash, createSign } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const BUNDLE_ID = process.env.BUNDLE_ID ?? "build.rodeo.app";
const keyId = process.env.ASC_KEY_ID;
const issuer = process.env.ASC_ISSUER_ID;
if (!keyId || !issuer) {
  console.error("Set ASC_KEY_ID and ASC_ISSUER_ID.");
  process.exit(1);
}
const key = readFileSync(join(homedir(), ".appstoreconnect", "private_keys", `AuthKey_${keyId}.p8`));

let cached = { token: "", exp: 0 };
function token() {
  const now = Math.floor(Date.now() / 1000);
  if (cached.exp - 60 > now) return cached.token;
  const b64 = (v) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const unsigned = `${b64({ alg: "ES256", kid: keyId, typ: "JWT" })}.${b64({ iss: issuer, iat: now, exp: now + 1200, aud: "appstoreconnect-v1" })}`;
  const sig = createSign("SHA256").update(unsigned).sign({ key, dsaEncoding: "ieee-p1363" });
  cached = { token: `${unsigned}.${sig.toString("base64url")}`, exp: now + 1200 };
  return cached.token;
}

async function api(method, path, body, ok = []) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`https://api.appstoreconnect.apple.com${path}`, {
      method,
      headers: { Authorization: `Bearer ${token()}`, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    const json = text ? JSON.parse(text) : {};
    if ((res.status === 429 || res.status >= 500) && attempt < 5) {
      await new Promise((r) => setTimeout(r, 5000 * (attempt + 1)));
      continue;
    }
    if (!res.ok && !ok.includes(res.status)) {
      throw new Error(`${method} ${path} → ${res.status} ${(json.errors ?? []).map((e) => `${e.code}: ${e.detail}`).join("; ")}`);
    }
    return { status: res.status, ...json };
  }
}

async function all(path) {
  const out = [];
  for (let next = path; next; ) {
    const r = await api("GET", next);
    out.push(...r.data);
    next = r.links?.next ? r.links.next.replace("https://api.appstoreconnect.apple.com", "") : null;
  }
  return out;
}

/** The fields of a listing page: "## Name (30)" and the text under it. */
function fields(file) {
  const out = {};
  for (const part of readFileSync(join(ROOT, "listing", file), "utf8").split(/^## /m).slice(1)) {
    const head = part.slice(0, part.indexOf("\n"));
    out[head.replace(/\s*\(.*$/, "").trim()] = part.slice(head.length).trim();
  }
  return out;
}

async function app() {
  const found = (await all(`/v1/apps?filter[bundleId]=${BUNDLE_ID}`)).find((a) => a.attributes.bundleId === BUNDLE_ID);
  if (!found) throw new Error(`App Store Connect has no app with the bundle id ${BUNDLE_ID}: make its record first.`);
  return found;
}

async function editable(appId) {
  const infos = await all(`/v1/apps/${appId}/appInfos`);
  const info = infos.find((i) => i.attributes.appStoreState !== "READY_FOR_SALE") ?? infos[0];
  const versions = await all(`/v1/apps/${appId}/appStoreVersions?filter[platform]=IOS`);
  const version = versions.find((v) => ["PREPARE_FOR_SUBMISSION", "DEVELOPER_REJECTED", "REJECTED", "METADATA_REJECTED"].includes(v.attributes.appStoreState)) ?? versions[0];
  return { info, version };
}

async function status() {
  const a = await app();
  const { info, version } = await editable(a.id);
  console.log(`${a.attributes.name} (${a.id}), ${a.attributes.primaryLocale}, sku ${a.attributes.sku}`);
  console.log(`version ${version.attributes.versionString}: ${version.attributes.appStoreState}; info: ${info.attributes.appStoreState}`);
  for (const b of (await all(`/v1/builds?filter[app]=${a.id}&limit=5`)).slice(0, 5)) console.log(`build ${b.attributes.version}: ${b.attributes.processingState}, uploaded ${b.attributes.uploadedDate}`);
  for (const loc of await all(`/v1/appStoreVersions/${version.id}/appStoreVersionLocalizations`)) {
    const sets = await all(`/v1/appStoreVersionLocalizations/${loc.id}/appScreenshotSets`);
    for (const s of sets) console.log(`${loc.attributes.locale} ${s.attributes.screenshotDisplayType}: ${(await all(`/v1/appScreenshotSets/${s.id}/appScreenshots`)).length} pictures`);
  }
}

async function text() {
  const f = fields("app-store.md");
  const a = await app();
  const { info, version } = await editable(a.id);
  const url = (name) => new RegExp(`^- ${name}:\\s*(\\S+)`, "m").exec(f.URLs)?.[1];
  for (const loc of await all(`/v1/appInfos/${info.id}/appInfoLocalizations`)) {
    await api("PATCH", `/v1/appInfoLocalizations/${loc.id}`, { data: { type: "appInfoLocalizations", id: loc.id, attributes: { name: f.Name, subtitle: f.Subtitle, privacyPolicyUrl: url("Privacy policy") } } });
    console.log(`name, subtitle and privacy address: ${loc.attributes.locale}`);
  }
  for (const loc of await all(`/v1/appStoreVersions/${version.id}/appStoreVersionLocalizations`)) {
    await api("PATCH", `/v1/appStoreVersionLocalizations/${loc.id}`, { data: { type: "appStoreVersionLocalizations", id: loc.id, attributes: {
      description: f.Description, keywords: f.Keywords, promotionalText: f["Promotional text"], supportUrl: url("Support"), marketingUrl: url("Marketing"),
    } } });
    console.log(`description, keywords, promotional text and addresses: ${loc.attributes.locale}`);
  }
  await api("PATCH", `/v1/appStoreVersions/${version.id}`, { data: { type: "appStoreVersions", id: version.id, attributes: { copyright: f.Copyright } } });
  await api("PATCH", `/v1/appInfos/${info.id}`, { data: { type: "appInfos", id: info.id, relationships: {
    primaryCategory: { data: { type: "appCategories", id: "PRODUCTIVITY" } },
    secondaryCategory: { data: { type: "appCategories", id: "GRAPHICS_AND_DESIGN" } },
  } } });
  console.log("copyright and categories");
}

/** Reserves, uploads and commits one picture in a set. */
async function upload(setId, file) {
  const bytes = readFileSync(file);
  const res = await api("POST", "/v1/appScreenshots", { data: { type: "appScreenshots", attributes: { fileName: basename(file), fileSize: bytes.length }, relationships: { appScreenshotSet: { data: { type: "appScreenshotSets", id: setId } } } } });
  for (const op of res.data.attributes.uploadOperations) {
    const put = await fetch(op.url, { method: op.method, headers: Object.fromEntries(op.requestHeaders.map((h) => [h.name, h.value])), body: bytes.subarray(op.offset, op.offset + op.length) });
    if (!put.ok) throw new Error(`upload ${file} → ${put.status}`);
  }
  await api("PATCH", `/v1/appScreenshots/${res.data.id}`, { data: { type: "appScreenshots", id: res.data.id, attributes: { uploaded: true, sourceFileChecksum: createHash("md5").update(bytes).digest("hex") } } });
}

async function pictures() {
  const a = await app();
  const { version } = await editable(a.id);
  const SETS = [["APP_IPHONE_67", "ios-phone"], ["APP_IPAD_PRO_3GEN_129", "ios-ipad"]];
  for (const loc of await all(`/v1/appStoreVersions/${version.id}/appStoreVersionLocalizations`)) {
    const sets = await all(`/v1/appStoreVersionLocalizations/${loc.id}/appScreenshotSets`);
    for (const [type, folder] of SETS) {
      const dir = join(ROOT, "out", folder);
      const files = readdirSync(dir).filter((n) => n.endsWith(".png")).sort();
      let set = sets.find((s) => s.attributes.screenshotDisplayType === type);
      if (!set) set = (await api("POST", "/v1/appScreenshotSets", { data: { type: "appScreenshotSets", attributes: { screenshotDisplayType: type }, relationships: { appStoreVersionLocalization: { data: { type: "appStoreVersionLocalizations", id: loc.id } } } } })).data;
      // the set is replaced whole, so its order is the folder's
      for (const old of await all(`/v1/appScreenshotSets/${set.id}/appScreenshots`)) await api("DELETE", `/v1/appScreenshots/${old.id}`);
      for (const name of files) await upload(set.id, join(dir, name));
      console.log(`${loc.attributes.locale} ${type}: ${files.length} pictures`);
    }
  }
}

async function review() {
  const a = await app();
  const { version } = await editable(a.id);
  const envFile = process.env.STORE_REVIEW_ENV ?? join(homedir(), ".config", "rodeo", "store-review.env");
  if (!existsSync(envFile)) throw new Error(`no ${envFile}: the reviewers' address and code`);
  const env = Object.fromEntries(readFileSync(envFile, "utf8").split("\n").filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]));
  const page = readFileSync(join(ROOT, "listing", "review-notes.md"), "utf8");
  const notes = page.slice(page.indexOf("\n", page.indexOf("## App Review notes")) + 1, page.indexOf("## Before these notes are used")).trim()
    .replace("REVIEW_EMAIL", env.STORE_REVIEW_EMAIL).replace("REVIEW_CODE", env.STORE_REVIEW_CODE);
  if (notes.length > 4000) throw new Error(`the notes are ${notes.length} characters; Apple takes 4000`);
  const contact = (process.env.REVIEW_CONTACT ?? "").split(",").map((s) => s.trim());
  const attributes = { demoAccountRequired: true, demoAccountName: env.STORE_REVIEW_EMAIL, demoAccountPassword: env.STORE_REVIEW_CODE, notes };
  if (contact.length === 3) Object.assign(attributes, { contactFirstName: contact[0].split(" ")[0], contactLastName: contact[0].split(" ").slice(1).join(" "), contactPhone: contact[1], contactEmail: contact[2] });
  const had = await api("GET", `/v1/appStoreVersions/${version.id}/appStoreReviewDetail`, undefined, [404]);
  if (had.status === 404 || !had.data) await api("POST", "/v1/appStoreReviewDetails", { data: { type: "appStoreReviewDetails", attributes, relationships: { appStoreVersion: { data: { type: "appStoreVersions", id: version.id } } } } });
  else await api("PATCH", `/v1/appStoreReviewDetails/${had.data.id}`, { data: { type: "appStoreReviewDetails", id: had.data.id, attributes } });
  console.log(`review notes (${notes.length} characters) and the reviewers' sign-in`);
}

async function build() {
  const a = await app();
  const { version } = await editable(a.id);
  const builds = await all(`/v1/builds?filter[app]=${a.id}&filter[preReleaseVersion.version]=${version.attributes.versionString}&sort=-uploadedDate&limit=5`);
  const ready = builds.find((b) => b.attributes.processingState === "VALID");
  if (!ready) throw new Error(`no processed build of ${version.attributes.versionString} yet (${builds.map((b) => b.attributes.processingState).join(", ") || "none uploaded"})`);
  await api("PATCH", `/v1/appStoreVersions/${version.id}/relationships/build`, { data: { type: "builds", id: ready.id } });
  console.log(`build ${ready.attributes.version} is the version's`);
}

const steps = { status, text, pictures, review, build };
const want = process.argv[2] ?? "status";
for (const name of want === "all" ? ["text", "pictures", "review", "status"] : [want]) {
  if (!steps[name]) {
    console.error(`no step ${name}: status, text, pictures, review, build or all`);
    process.exit(1);
  }
  await steps[name]();
}
