// Runs in the page before any of its scripts. Defines window.__rodeoShell, the page's whole
// view of the desktop shell (web/src/platform/shell.ts): call() for commands, on() for events.
(() => {
  const listeners = new Map();

  // Android's web view cannot hand a request's body to the shell, so Tauri sends everything there
  // as JSON text and bytes would go as a list of numbers, one by one. They go as base64 instead
  // (the browser encodes it off the page's thread), and the shell decodes it (files.rs, write_chunk).
  const asBase64 = (bytes) =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const text = String(reader.result);
        resolve(text.slice(text.indexOf(",") + 1));
      };
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(new Blob([bytes]));
    });

  const shell = {
    // the system the shell runs on ("macos", "windows", "linux", "ios", "android"); the Rust side puts it in
    os: "%RODEO_OS%",
    // the Rodeo server the app signs in to and calls ("https://rodeo.build")
    server: "%RODEO_SERVER%",
    call(command, args, bytes) {
      const invoke = window.__TAURI_INTERNALS__.invoke;
      const headers = { "x-rodeo-args": JSON.stringify(args ?? {}) };
      const pending =
        bytes === undefined
          ? invoke(command, { args: args ?? {} })
          : shell.os === "android"
            ? asBase64(bytes).then((text) => invoke(command, text, { headers }))
            : invoke(command, bytes, { headers });
      return pending.catch((err) => {
        throw new Error(typeof err === "string" ? err : (err && err.message) || String(err));
      });
    },
    on(event, handler) {
      let set = listeners.get(event);
      if (!set) {
        set = new Set();
        listeners.set(event, set);
      }
      set.add(handler);
      return () => {
        set.delete(handler);
      };
    },
  };

  // Called by the Rust side through webview.eval(); not part of the page's API.
  Object.defineProperty(shell, "_emit", {
    value(event, payload) {
      const set = listeners.get(event);
      if (!set) return;
      for (const handler of [...set]) {
        try {
          handler(payload);
        } catch (err) {
          console.error(err);
        }
      }
    },
    enumerable: false,
  });

  Object.defineProperty(window, "__rodeoShell", {
    value: shell,
    writable: false,
    enumerable: false,
    configurable: false,
  });
})();
