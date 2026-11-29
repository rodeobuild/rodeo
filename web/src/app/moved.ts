// The editor's move to its own address. It used to be served at the site's address (rodeo.build) and
// is now at app.<that address>, a different origin, so the settings a browser kept for it (theme,
// language, Work Like layout, palettes, shortcuts…) stayed behind. On the first visit to the new
// address this fetches them across, once: a hidden frame of the old address (public/moved.html) posts
// them here, they are written where nothing is set yet, and the page reloads to start with them.
// Recent files and recovery copies cannot cross (file handles belong to their origin). The request for
// that page also lets the server carry an old sign-in over (server/src/http.ts, hostSplit).

const DONE = "openvwx.moved";
const TRIES = "openvwx.moved.tries";
/** what stays behind: marks that belong to one address, or to the drawings that were open there */
const LEAVE = [/^openvwx\.moved/, /^openvwx\.docTabs$/, /^openvwx\.credit\.before$/, /^openvwx\.mail\.draft\./, /^openvwx\.probe$/];

/** Whether the server knows this browser as someone signed in. */
function signedIn(): Promise<boolean> {
  return fetch("/api/me", { credentials: "same-origin" })
    .then((r) => (r.ok ? (r.json() as Promise<{ user?: unknown }>) : null))
    .then((me) => Boolean(me && me.user))
    .catch(() => false);
}

function fetchOldSettings(): void {
  if (!location.hostname.startsWith("app.") || window.top !== window.self) return;
  let tries = 0;
  try {
    if (localStorage.getItem(DONE) !== null) return;
    tries = Number(localStorage.getItem(TRIES) ?? 0);
  } catch {
    return; // storage blocked: nothing could be kept
  }
  const old = `${location.protocol}//${location.host.slice("app.".length)}`;
  const signedInBefore = signedIn();
  const frame = document.createElement("iframe");
  frame.hidden = true;
  frame.setAttribute("aria-hidden", "true");
  frame.src = `${old}/moved.html`;

  const finish = (answered: boolean): void => {
    clearTimeout(timer);
    removeEventListener("message", onMessage);
    frame.remove();
    try {
      // an old address that never answers (a server that always had the editor here) is asked three times, then left
      if (answered || tries >= 2) localStorage.setItem(DONE, answered ? "1" : "0");
      else localStorage.setItem(TRIES, String(tries + 1));
    } catch {
      // nothing to do
    }
  };
  const onMessage = (e: MessageEvent): void => {
    if (e.origin !== old || e.source !== frame.contentWindow) return;
    const data = e.data as { type?: unknown; items?: unknown } | null;
    if (!data || data.type !== "rodeo-moved" || typeof data.items !== "object" || data.items === null) return;
    let written = 0;
    try {
      for (const [key, value] of Object.entries(data.items as Record<string, unknown>)) {
        if (!key.startsWith("openvwx.") || typeof value !== "string" || LEAVE.some((re) => re.test(key))) continue;
        if (localStorage.getItem(key) !== null) continue;
        localStorage.setItem(key, value);
        written++;
      }
    } catch {
      // storage full or blocked: what was written stays
    }
    finish(true);
    // start again with the settings, unless a drawing is already open (the start screen is hidden then)
    const fresh = (): boolean => {
      const welcome = document.getElementById("welcome");
      return !welcome || !welcome.hidden;
    };
    if (written > 0) {
      if (fresh()) location.reload();
      return;
    }
    // Asking for that page also carried an old sign-in across (the server re-sends its cookie for both
    // addresses), after this page had already started signed out: start again signed in.
    void Promise.all([signedInBefore, signedIn()]).then(([before, now]) => {
      if (!before && now && fresh()) location.reload();
    });
  };
  const timer = setTimeout(() => finish(false), 6000);
  addEventListener("message", onMessage);
  (document.body ?? document.documentElement).append(frame);
}

fetchOldSettings();
