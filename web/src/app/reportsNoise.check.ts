// Node check of which errors the editor reports (isNoiseStack in reports.ts). Run from web/: npx tsx src/app/reportsNoise.check.ts

import assert from "node:assert/strict";

// reports.ts installs listeners when it loads, so the browser pieces it touches are stubbed first
const noop = () => {};
const stub = { addEventListener: noop, removeEventListener: noop, createElement: () => ({ getContext: () => null }) };
const fakes: Record<string, unknown> = {
  window: { ...stub, innerWidth: 1, innerHeight: 1, devicePixelRatio: 1 },
  document: { ...stub, querySelector: () => null, visibilityState: "visible" },
  location: { href: "https://app.rodeo.build/", origin: "https://app.rodeo.build" },
  navigator: { userAgent: "node", onLine: true, hardwareConcurrency: 1, maxTouchPoints: 0 },
};
for (const [name, value] of Object.entries(fakes)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
const { isNoiseStack, isOutsideMessage } = await import("./reports.ts");

const RODEO = "https://rodeo.build";
const APP = "https://app.rodeo.build";

// injected by a browser or app: noise
const injected = [
  "undefined is not an object (evaluating 'window.__27632_Friendly.mediaPlayerBridge.resumePlayingInBackground')\n@https://rodeo.build/:1:66",
  "window.ethereum.selectedAddress = undefined\nglobal code@https://rodeo.build/:1:16",
  "ReferenceError: copy is not defined\n    at <anonymous>:22:3",
  "Error: boom\n    at inject (chrome-extension://abcdef/content.js:3:9)\n    at https://rodeo.build/assets/main-DJV7-M2k.js:2024:512210",
];
for (const stack of injected) assert.equal(isNoiseStack(stack, RODEO), true, stack);

// Rodeo's own scripts (Chrome and Safari/Firefox forms): kept
const own = [
  "Error: x\n    at po (https://rodeo.build/assets/png-BOB0fk_x.js:1:54999)\n    at async nQt.openReading (https://rodeo.build/assets/main-DJV7-M2k.js:2024:512210)",
  "u_@https://rodeo.build/assets/three.module-CFoHAk5a.js:4201:8854\nEe@https://rodeo.build/assets/three.module-CFoHAk5a.js:4225:1200",
];
for (const stack of own) assert.equal(isNoiseStack(stack, RODEO), false, stack);
assert.equal(isNoiseStack("Error: x\n    at f (https://app.rodeo.build/assets/main-xyz.js:1:2)", APP), false);
assert.equal(isNoiseStack("Error: x\n    at f (http://localhost:5291/src/app/x.ts:1:2)", "http://localhost:5291"), false);

// the same frames from another origin are not this page's: noise
assert.equal(isNoiseStack("Error: x\n    at f (https://rodeo.build/assets/main-xyz.js:1:2)", APP), true);
assert.equal(isNoiseStack("Error: x\n    at f (https://evil.example/assets/main-xyz.js:1:2)", RODEO), true);
// a page file that is not a script is not Rodeo's code
assert.equal(isNoiseStack("Error: x\n    at https://rodeo.build/styles.css:1:2", RODEO), true);

// no stack, or no frame location: still reported
assert.equal(isNoiseStack(undefined, RODEO), false);
assert.equal(isNoiseStack("", RODEO), false);
assert.equal(isNoiseStack("Error: x", RODEO), false);

// a message no code of Rodeo's gives, which came with no stack to tell it by: noise; anything else is kept
assert.equal(isOutsideMessage("Object Not Found Matching Id:2, MethodName:update, ParamCount:4"), true);
assert.equal(isOutsideMessage("Object not found"), false);
assert.equal(isOutsideMessage("Opening failed: Object Not Found Matching Id:2, MethodName:update, ParamCount:4"), false);

console.log("reportsNoise: all passed");
