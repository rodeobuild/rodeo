// in the app, calls to the server go where the server is (platform/shellNet.ts): before anything makes one
import "./platform/shellNet.ts";
// error reports first, so an error while the rest starts up is reported too
import "./app/reports.ts";
// the settings kept at the editor's old address, fetched once
import "./app/moved.ts";
import "./app/visits.ts";
// ?send=<token>: a file sent through a link (send a file), opened here (app/sendOpen.ts)
import "./app/sendOpen.ts";
import "./features/index.ts";
import { App } from "./app/app.ts";
import { appContext } from "./app/ext.ts";
import { startLanguage } from "./app/i18n.ts";
import { runMenuCommand } from "./app/menubar.ts";
import { designableViewport, editDesignLayer, returnToViewport } from "./app/symbolEdit.ts";
import { store } from "./app/state.ts";
import { prefs, setPrefs } from "./app/prefs.ts";
import { titleTips } from "./app/screenTips.ts";
import { installShellLinks } from "./app/shellLinks.ts";
import { renderStatus } from "./features/render/bridge.ts";
import { patchRender, renderSettings } from "./features/render/settings.ts";
import { inShell } from "./platform/shell.ts";
import { loadCsgWasm } from "./app/csgWasm.ts";
import { withWasm } from "./app/formatWasm.ts";
import { warmFormat, warmStartFormats } from "./app/formatWarm.ts";

// the booleans' WebAssembly (solid cuts, joins, wall openings in 3D), started now so it is in before the first one
void loadCsgWasm();
// @rodeo.build/codecs' WebAssembly (zlib, gzip, XML), which most imports use, started now too, and its XML reads warmed
// when idle (they go to the module only once warm)
void warmFormat("codecs");
// @rodeo.build/vwx's WebAssembly (the .vwx container: Snappy chunks in and out), which every open and save uses
void withWasm(import("@rodeo.build/vwx/wasm"), "vwx").catch(() => undefined);
// @rodeo.build/geom's WebAssembly (section cuts, polyline maths, shape cutting), started now so the first redraw or cut runs in it
void withWasm(import("@rodeo.build/geom/wasm"), "geom").catch(() => undefined);

// the desktop app: links and window.open leave for the system's browser, and the window stays on the editor
if (inShell()) installShellLinks();

// the interface's language first, so the editor isn't seen in English before it
void startLanguage().then(() => {
  new App().start();
  titleTips();
  // the start screen is up: the readers of the recent formats (or vwx, dwg and dxf) warm at idle, before a file is dropped
  warmStartFormats();
  // The desktop app's test bridge and the measuring scripts drive the editor through this; nothing
  // sets __rodeoTest in a normal run.
  if ((globalThis as { __rodeoTest?: boolean }).__rodeoTest === true) {
    (globalThis as { __rodeoApp?: unknown }).__rodeoApp = {
      appContext,
      store,
      render: { status: renderStatus, settings: renderSettings, patch: patchRender },
      prefs,
      setPrefs,
      /** Edit Design Layer and Return to Viewport, as the viewport menu runs them (the test drives them directly). */
      designLayer: { designable: designableViewport, enter: editDesignLayer, back: returnToViewport },
      /** Runs the command at a menu path ("Help › Check for Updates…"); false when it isn't there. */
      menu: runMenuCommand,
      /** Runs a Python script as Run Script does, and gives back what it printed. */
      python: async (code: string) => {
        const { runScript } = await import("./features/python/runner.ts");
        const out: string[] = [];
        const done = await runScript(code, "test.py", { print: (kind, text) => out.push(`${kind}: ${text}`) });
        return { out, error: done.error, steps: done.steps };
      },
    };
  }
});
