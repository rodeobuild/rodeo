// Finishes the Android project `tauri android init` writes (src-tauri/gen/android, not kept in git) with
// the parts Tauri has no setting for, from files that are kept:
//   - the app's launcher icons (src-tauri/icons/android), in place of Tauri's own;
//   - MainActivity's intent filters: links to build.rodeo.app: (the sign-in coming back from the browser),
//     and documents (VIEW with a content address, so Rodeo is offered for them);
//   - the microphone permissions the voice commands need (the web view records audio);
//   - no cloud backup of the application (the kept sign-in must not leave the device).
//   - the upload key Google Play asks a release to be signed with, when its settings are on this machine.
// The XML edits are between markers, so a run replaces what an earlier run wrote and never duplicates it.
// Safe to run again.
//
//   node scripts/android-prepare.mjs        (npm run android:init runs it after `tauri android init`)
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const tauri = resolve(here, "..", "src-tauri");
const gen = join(tauri, "gen", "android");
const res = join(gen, "app", "src", "main", "res");
const manifestPath = join(gen, "app", "src", "main", "AndroidManifest.xml");

if (!existsSync(manifestPath)) {
  console.error(`android-prepare: ${manifestPath} is missing. Run \`npx tauri android init\` first (npm run android:init does both).`);
  process.exit(1);
}

const BEGIN = "<!-- rodeo:begin -->";
const END = "<!-- rodeo:end -->";

// Remove what an earlier run wrote between the markers, so the next insert starts from the same text.
let manifest = readFileSync(manifestPath, "utf8");
const marked = new RegExp(`[ \\t]*${BEGIN}[\\s\\S]*?${END}[ \\t]*\\n?`, "g");
manifest = manifest.replace(marked, "");

// microphone for voice commands, read by the web view
const permissions = [
  "    <uses-permission android:name=\"android.permission.RECORD_AUDIO\" />",
  "    <uses-permission android:name=\"android.permission.MODIFY_AUDIO_SETTINGS\" />",
];
const internet = /(\s*<uses-permission android:name="android.permission.INTERNET" \/>)/;
if (!internet.test(manifest)) {
  console.error("android-prepare: the manifest has no INTERNET permission line to insert after.");
  process.exit(1);
}
manifest = manifest.replace(internet, (whole) => `${whole}\n    ${BEGIN}\n${permissions.join("\n")}\n    ${END}`);

// links and documents: intent filters on MainActivity
const filters = [
  "            <intent-filter>",
  "                <action android:name=\"android.intent.action.VIEW\" />",
  "                <category android:name=\"android.intent.category.DEFAULT\" />",
  "                <category android:name=\"android.intent.category.BROWSABLE\" />",
  "                <data android:scheme=\"build.rodeo.app\" />",
  "            </intent-filter>",
  "            <intent-filter>",
  "                <action android:name=\"android.intent.action.VIEW\" />",
  "                <category android:name=\"android.intent.category.DEFAULT\" />",
  "                <data android:scheme=\"content\" />",
  "                <data android:mimeType=\"*/*\" />",
  "            </intent-filter>",
];
const activity = /<activity\b[^>]*android:name="\.MainActivity"[\s\S]*?<\/activity>/;
const found = manifest.match(activity);
if (!found) {
  console.error("android-prepare: the manifest has no MainActivity to add intent filters to.");
  process.exit(1);
}
const withFilters = found[0].replace(/<\/activity>$/, `    ${BEGIN}\n${filters.join("\n")}\n            ${END}\n        </activity>`);
manifest = manifest.replace(found[0], withFilters);

// no cloud backup of the application: the kept sign-in must stay on this device
if (!/android:allowBackup=/.test(manifest)) {
  manifest = manifest.replace(/<application\b/, "<application\n        android:allowBackup=\"false\"");
} else {
  manifest = manifest.replace(/android:allowBackup="[^"]*"/, "android:allowBackup=\"false\"");
}

writeFileSync(manifestPath, manifest);

// The upload key for Google Play. Gradle signs the release bundle when the key's settings are found: a
// properties file kept outside the repository (storeFile, storePassword, keyAlias, keyPassword), named by
// RODEO_ANDROID_KEYSTORE or at ~/.config/rodeo/android/keystore.properties. Without it a release is unsigned.
const gradlePath = join(gen, "app", "build.gradle.kts");
const K_BEGIN = "// rodeo:begin";
const K_END = "// rodeo:end";
let gradle = readFileSync(gradlePath, "utf8").replace(new RegExp(`[ \\t]*${K_BEGIN}[\\s\\S]*?${K_END}[ \\t]*\\n?`, "g"), "");
const keySettings = process.env.RODEO_ANDROID_KEYSTORE || join(homedir(), ".config", "rodeo", "android", "keystore.properties");
const signed = existsSync(keySettings);
if (signed) {
  const signing = [
    `    ${K_BEGIN}`,
    `    val uploadKey = Properties().apply { file(${JSON.stringify(keySettings)}).inputStream().use { load(it) } }`,
    "    signingConfigs {",
    "        create(\"release\") {",
    "            storeFile = file(uploadKey.getProperty(\"storeFile\"))",
    "            storePassword = uploadKey.getProperty(\"storePassword\")",
    "            keyAlias = uploadKey.getProperty(\"keyAlias\")",
    "            keyPassword = uploadKey.getProperty(\"keyPassword\")",
    "        }",
    "    }",
    `    ${K_END}`,
  ].join("\n");
  if (!/\n    buildTypes \{/.test(gradle) || !/getByName\("release"\) \{\n/.test(gradle)) {
    console.error("android-prepare: build.gradle.kts has no buildTypes or release block to sign.");
    process.exit(1);
  }
  gradle = gradle.replace(/\n    buildTypes \{/, (whole) => `\n${signing}${whole}`);
  gradle = gradle.replace(/getByName\("release"\) \{\n/, (whole) => `${whole}            ${K_BEGIN}\n            signingConfig = signingConfigs.getByName("release")\n            ${K_END}\n`);
}
writeFileSync(gradlePath, gradle);

// launcher icons: every file under src-tauri/icons/android goes to the same place under res/
const icons = join(tauri, "icons", "android");
let copied = 0;
function copyTree(from) {
  for (const name of readdirSync(from)) {
    const source = join(from, name);
    if (statSync(source).isDirectory()) {
      copyTree(source);
      continue;
    }
    const target = join(res, relative(icons, source));
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(source, target);
    copied += 1;
  }
}
if (existsSync(icons) && existsSync(res)) {
  copyTree(icons);
} else {
  console.warn(`android-prepare: no icons in ${icons}; Tauri's icons stay.`);
}

console.log(`android-prepare: manifest updated, ${copied} icon files copied into ${res}; release ${signed ? "signed with the upload key" : "unsigned (no upload key settings)"}`);
