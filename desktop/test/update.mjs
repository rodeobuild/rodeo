// Checks an update from inside the app, end to end, on a Mac: an old copy of the test build is told of
// a newer release, downloads it from a loopback server standing in for GitHub's release files, checks
// its signature, installs it over itself and starts again as the new version. Before that, the same
// copy must refuse every release that is not what it says it is, and stay as it was.
//
// It needs two builds of the test app, the newer one with its signed update file. In desktop/, with
// the update key in TAURI_SIGNING_PRIVATE_KEY (and TAURI_SIGNING_PRIVATE_KEY_PASSWORD):
//
//   npm run build:test
//   ditto src-tauri/target/debug/bundle/macos/Rodeo.app /tmp/rodeo-update/old/Rodeo.app
//   npx tauri build --debug --bundles app --features testhook --config src-tauri/tauri.test.conf.json \
//     --config src-tauri/tauri.updater.conf.json --config '{"version":"9.9.9"}'
//   node test/update.mjs --old /tmp/rodeo-update/old/Rodeo.app \
//     --update src-tauri/target/debug/bundle/macos/Rodeo.app.tar.gz --version 9.9.9 --work /tmp/rodeo-update/run
//
// (A key of your own works too: `npx tauri signer generate`, and its public key given to both builds
// with one more --config '{"plugins":{"updater":{"pubkey":"…"}}}'.)
//
// --work is a folder the test may write: the old copy is copied there and updated there, so the one
// given is left alone. The update's signature is read from <update>.sig. The test build takes the
// address of the releases from RODEO_UPDATE_BASE; the app people use has no such switch.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { join, resolve } from "node:path";
import { launch } from "./drivers.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const argv = process.argv.slice(2);
const opt = (name) => {
  const i = argv.indexOf(`--${name}`);
  return i < 0 ? null : argv[i + 1];
};
const oldApp = opt("old");
const updateFile = opt("update");
const NEW = opt("version");
const work = opt("work");
if (!oldApp || !updateFile || !NEW || !work || process.platform !== "darwin") {
  console.error("usage (macOS): node test/update.mjs --old <Rodeo.app> --update <Rodeo.app.tar.gz> --version <its version> --work <folder>");
  process.exit(2);
}

let failures = 0;
function record(name, ok, detail = {}) {
  if (!ok) failures++;
  console.error(`${ok ? "pass" : "FAIL"}  ${name}  ${JSON.stringify(detail)}`);
}

/** CFBundleShortVersionString of an app bundle. */
function bundleVersion(app) {
  return execFileSync("/usr/libexec/PlistBuddy", ["-c", "Print :CFBundleShortVersionString", join(app, "Contents", "Info.plist")], { encoding: "utf8" }).trim();
}

/** The ids of the processes running the app at this path. */
function running(app) {
  try {
    return execFileSync("pgrep", ["-f", join(app, "Contents", "MacOS") + "/"], { encoding: "utf8" }).split("\n").filter(Boolean).map(Number);
  } catch {
    return [];
  }
}

// the copy that gets updated
mkdirSync(work, { recursive: true });
const app = join(resolve(work), "Rodeo.app");
rmSync(app, { recursive: true, force: true });
execFileSync("ditto", [oldApp, app]);
const OLD = bundleVersion(app);

// The releases, as GitHub would serve them: <base>/desktop-v<version>/latest.json and the files it names.
const good = readFileSync(updateFile);
const signature = readFileSync(`${updateFile}.sig`, "utf8").trim();
const spoiled = Buffer.from(good);
spoiled[spoiled.length >> 1] ^= 0x01;
const served = { spoiled: false, requests: [] };
let base = "";
const platforms = (file) => ({ "darwin-aarch64": { url: `${base}/files/${file}`, signature }, "darwin-x86_64": { url: `${base}/files/${file}`, signature } });
const manifests = {
  // the real one
  [NEW]: () => ({ version: NEW, platforms: platforms("Rodeo.app.tar.gz") }),
  // a release whose manifest is for another version
  "9.9.8": () => ({ version: NEW, platforms: platforms("Rodeo.app.tar.gz") }),
  // an older file passed off under a version of its own: the signature is for NEW's file, not for 9.9.7
  "9.9.7": () => ({ version: "9.9.7", platforms: platforms("Rodeo.app.tar.gz") }),
  // not newer than the copy running
  "0.0.1": () => ({ version: "0.0.1", platforms: platforms("Rodeo.app.tar.gz") }),
};
const server = createServer((req, res) => {
  const path = (req.url ?? "/").split("?")[0];
  served.requests.push(path);
  const manifest = /^\/desktop-v([0-9.]+)\/latest\.json$/.exec(path);
  if (manifest && manifests[manifest[1]]) {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(manifests[manifest[1]]()));
  } else if (path === "/files/Rodeo.app.tar.gz") {
    const body = served.spoiled ? spoiled : good;
    res.setHeader("Content-Type", "application/octet-stream");
    res.setHeader("Content-Length", String(body.length));
    // in pieces, so there is progress to tell
    let at = 0;
    const step = () => {
      if (at >= body.length) return res.end();
      res.write(body.subarray(at, (at += 1 << 20)), () => setTimeout(step, 2));
    };
    step();
  } else {
    res.statusCode = 404;
    res.end("not found");
  }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
base = `http://127.0.0.1:${server.address().port}`;
process.env.RODEO_TAURI_APP = app;
process.env.RODEO_UPDATE_BASE = base;

const CALL = `const call = (c, a) => window.__rodeoShell.call(c, a).then((v) => ({ ok: v }), (e) => ({ err: String(e && e.message || e) }));`;
// a button of the open dialog, or (noticeButton) of a notice: both can have one called Update
const BUTTON = `const find = async (where, label, ms) => { for (let i = 0; i < ms / 100; i++) { const b = [...document.querySelectorAll(where)].find((b) => (b.textContent || "").trim() === label); if (b) return b; await new Promise((r) => setTimeout(r, 100)); } throw new Error("no button " + label); };
  const button = (label, ms = 20000) => find(".menu-dialog button", label, ms); const noticeButton = (label, ms = 20000) => find("#toasts .notice button", label, ms);`;
const NOTICES = `const notices = () => [...document.querySelectorAll("#toasts .notice-text")].map((e) => e.textContent || "");`;

let d = await launch("tauri");
try {
  const info = await d.eval(`${CALL} return (await call("shell_info", {})).ok;`);
  record("the old copy says it can update itself", info.version === OLD && info.updates === true, { version: info.version, updates: info.updates });

  // GitHub's list of releases is the one thing stood in for inside the page; the download and the install
  // are the app's own. It is in place before the app's own quiet check, 20 seconds after it starts.
  await d.eval(`const real = window.fetch.bind(window);
    window.fetch = (input, init) => String(input && input.url || input).startsWith("https://api.github.com/repos/rodeobuild/rodeo/releases")
      ? Promise.resolve(new Response(JSON.stringify([{ tag_name: "desktop-v${NEW}", html_url: "https://github.com/rodeobuild/rodeo/releases/tag/desktop-v${NEW}", draft: false, prerelease: false }]), { headers: { "Content-Type": "application/json" } }))
      : real(input, init);`);

  // what must be refused
  const refusals = [
    ["a version that is not three numbers", `"9.9.9/../../x"`, /not a version/],
    ["a release that isn't there", `"8.8.8"`, /./],
    ["a release that is not newer", `"0.0.1"`, /^none$/],
    ["a manifest for another version", `"9.9.8"`, /announces version/],
    ["a file signed for another version", `"9.9.7"`, /./],
  ];
  for (const [name, version, expected] of refusals) {
    const out = await d.eval(`${CALL} return await call("update_fetch", { version: ${version} });`, 120000);
    record(`refused: ${name}`, typeof out.err === "string" && expected.test(out.err), { error: out.err ?? null });
  }
  served.spoiled = true;
  const bad = await d.eval(`${CALL} return await call("update_fetch", { version: "${NEW}" });`, 120000);
  served.spoiled = false;
  record("refused: a file changed after it was signed", typeof bad.err === "string", { error: bad.err ?? null });
  const none = await d.eval(`${CALL} return await call("update_install", {});`);
  record("nothing refused is kept to install", none.err === "nothing to install", { error: none.err ?? null });
  record("the old copy is untouched", bundleVersion(app) === OLD, { version: bundleVersion(app) });

  // the app's own check, 20 seconds after it started, offers the new version in a notice
  const quiet = await d.eval(`${NOTICES} for (let i = 0; i < 400; i++) { if (notices().some((t) => t === "Rodeo ${NEW} is available")) break; await new Promise((r) => setTimeout(r, 100)); }
    return { notices: notices(), buttons: [...document.querySelectorAll("#toasts .notice button")].map((b) => (b.textContent || "").trim()).filter(Boolean) };`, 60000);
  record("the quiet check offers the new version in a notice with Update", quiet.notices.includes(`Rodeo ${NEW} is available`) && quiet.buttons.includes("Update"), quiet);

  // The rest as a person does it: Help › Check for Updates…, Update, Restart Now.
  // a drawing with unsaved changes, to be asked about
  await d.eval(`document.getElementById("welcome-new").click();`);
  await d.eval(`const A = window.__rodeoApp; for (let i = 0; i < 600; i++) { if (A.store.session) return 1; await new Promise((r) => setTimeout(r, 100)); } throw new Error("no drawing");`, 70000);
  const drawn = await d.eval(`const run = await window.__rodeoApp.python("import vs\\nvs.Rect(0, 0, 10, 10)"); return { error: run.error ? run.error.message : null, dirty: window.__rodeoApp.store.session.dirty };`, 180000);
  record("a drawing has unsaved changes", drawn.error === null && drawn.dirty === true, drawn);

  const offered = await d.eval(`${BUTTON} if (!window.__rodeoApp.menu("Help › Check for Updates…")) throw new Error("no such command");
    const b = await button("Update"); const title = (document.querySelector(".menu-dialog")?.textContent || ""); b.click(); return title;`, 60000);
  record("Check for Updates offers the new version with Update", offered.includes(`Rodeo ${NEW} is available`), {});
  const fetched = await d.eval(`${BUTTON} ${NOTICES} const said = new Set();
    for (let i = 0; i < 3000; i++) { for (const t of notices()) said.add(t.replace(/\\d+%/, "N%").replace(/\\d+ MB/, "N MB"));
      if (notices().some((t) => t.includes("is ready to install")) || notices().some((t) => t.includes("couldn't"))) break; await new Promise((r) => setTimeout(r, 50)); }
    return [...said];`, 300000);
  record("the download tells its progress, then is ready", fetched.some((t) => /^Downloading Rodeo .*N%$/.test(t)) && fetched.includes(`Rodeo ${NEW} is ready to install`), { said: fetched });
  const one = await d.eval(`${NOTICES} return notices();`);
  record("one notice shows at a time", one.length === 1, { notices: one });

  const asked = await d.eval(`${BUTTON} ${NOTICES} (await noticeButton("Restart Now")).click(); const discard = await button("Discard and Restart");
    const text = document.querySelector(".menu-dialog")?.textContent || ""; (await button("Cancel")).click(); await new Promise((r) => setTimeout(r, 800));
    return { text, still: notices(), discard: !!discard };`, 60000);
  record("Restart Now asks about unsaved changes, and Cancel keeps the app and the notice", asked.text.includes("Restart Rodeo and discard unsaved changes to 1 drawing?") && asked.still.includes(`Rodeo ${NEW} is ready to install`) && bundleVersion(app) === OLD, { still: asked.still });

  const before = running(app);
  // the answer may never come back: the app goes away under it
  await d.eval(`${BUTTON} (await noticeButton("Restart Now")).click(); (await button("Discard and Restart")).click(); return 1;`, 60000).catch(() => {});
  let installed = false;
  let again = [];
  for (let i = 0; i < 300; i++) {
    await sleep(200);
    installed = bundleVersion(app) === NEW;
    again = running(app).filter((pid) => !before.includes(pid));
    if (installed && again.length > 0 && !running(app).some((pid) => before.includes(pid))) break;
  }
  record("the new version is installed over the old copy", installed, { version: bundleVersion(app) });
  record("the app started again by itself, the old process gone", again.length > 0 && !running(app).some((pid) => before.includes(pid)), { old: before, new: again });
  // that copy was started without the test bridge (a restart passes no environment): end it, and ask a fresh start
  for (const pid of running(app)) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // gone already
    }
  }
  await sleep(1500);
  process.env.RODEO_KEEP_DATA = "1";
  d = await launch("tauri");
  const now = await d.eval(`${CALL} return (await call("shell_info", {})).ok;`);
  record("the updated copy runs and says its version", now.version === NEW, { version: now.version });
  const recover = await d.eval(`await new Promise((r) => setTimeout(r, 3000)); return [...document.querySelectorAll(".menu-dialog, [role=dialog]")].some((e) => /Recover/.test(e.textContent || ""));`);
  record("the discarded drawing is not offered for recovery", recover === false, {});
} catch (err) {
  record("the run", false, { error: String(err?.stack ?? err) });
} finally {
  await d.close().catch(() => {});
  server.close();
}

if (!existsSync(app)) record("the app is still there", false, {});
console.log(failures === 0 ? "\nall update checks passed" : `\n${failures} update check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
