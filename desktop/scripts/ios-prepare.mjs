// Finishes the Xcode project `tauri ios init` writes (src-tauri/gen/apple, not kept in git) with the
// parts Tauri has no setting for, from files that are kept:
//   - the app's icons (src-tauri/icons/ios), in place of Tauri's own;
//   - the privacy manifest the App Store asks for (src-tauri/ios/PrivacyInfo.xcprivacy), in the app
//     target's folder, where XcodeGen takes it as a resource.
// Then XcodeGen writes the project again so it knows the new files. Safe to run again.
//
//   node scripts/ios-prepare.mjs        (npm run ios:init runs it after `tauri ios init`)
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const tauri = resolve(here, "..", "src-tauri");
const apple = join(tauri, "gen", "apple");

if (!existsSync(join(apple, "project.yml"))) {
  console.error(`ios-prepare: ${join(apple, "project.yml")} is missing. Run \`npx tauri ios init\` first (npm run ios:init does both).`);
  process.exit(1);
}

// the one folder ending _iOS is the app target's (its Info.plist and entitlements are in it)
const target = readdirSync(apple, { withFileTypes: true }).find((e) => e.isDirectory() && e.name.endsWith("_iOS"));
if (!target) {
  console.error(`ios-prepare: no app target folder (…_iOS) in ${apple}.`);
  process.exit(1);
}

const icons = join(tauri, "icons", "ios");
const iconSet = join(apple, "Assets.xcassets", "AppIcon.appiconset");
let copied = 0;
if (existsSync(icons) && existsSync(iconSet)) {
  for (const name of readdirSync(icons)) {
    if (!name.endsWith(".png")) continue;
    copyFileSync(join(icons, name), join(iconSet, name));
    copied += 1;
  }
}

copyFileSync(join(tauri, "ios", "PrivacyInfo.xcprivacy"), join(apple, target.name, "PrivacyInfo.xcprivacy"));

try {
  execFileSync("xcodegen", ["generate", "--spec", "project.yml"], { cwd: apple, stdio: "inherit" });
} catch {
  console.error("ios-prepare: xcodegen could not write the project (it comes with `brew install xcodegen`).");
  process.exit(1);
}
console.log(`ios-prepare: ${copied} icons and the privacy manifest are in ${apple}`);
