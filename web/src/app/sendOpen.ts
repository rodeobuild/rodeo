// Send a file: a link's file opened in the editor (?send=<token>, and &look=<id> when the link's "Open
// as" chip named a Work Like look). The bytes come from the server (GET /api/send/<token>/content), asked for
// with the password when the send has one, and open through the same path a dropped file takes
// (ctx.openAnyFile, as File › Open does). The address bar loses both parameters, as ?url= does
// (features/embed/fromUrl.ts). The server side is server/src/send.ts; the link page is web/src/send.

import { h } from "./dom.ts";
import { type AppContext, registerUrlHandler } from "./ext.ts";
import { showLoading } from "./loading.ts";
import { showDialog } from "./menubar.ts";
import { LOOKS, setLook } from "./looks/looks.ts";
import type { LookId } from "./looks/types.ts";
import { toast } from "./toast.ts";

/** A send's token, as the server makes it (22 or more URL-safe characters). */
const TOKEN = /^[A-Za-z0-9_-]{22,64}$/;

/** Removes parameters from the address bar, keeping the rest. */
function dropParams(...names: string[]): void {
  const url = new URL(location.href);
  for (const name of names) url.searchParams.delete(name);
  history.replaceState(history.state, "", `${url.pathname}${url.search}${url.hash}`);
}

/** The server's answer to a fetch of the bytes: the bytes, or why not. */
type Got = { ok: true; bytes: Uint8Array } | { ok: false; status: number; code: string | null; message: string };

/** The bytes of a send, with the password when there is one; progress reports the fraction got when the size is known. */
async function fetchSend(token: string, password: string, progress: (fraction: number | null) => void, signal: AbortSignal): Promise<Got> {
  const headers: Record<string, string> = { "X-Requested-With": "openvwx" };
  if (password !== "") headers["X-Send-Password"] = password;
  const res = await fetch(`/api/send/${token}/content?kind=open`, { credentials: "same-origin", headers, signal });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: unknown; code?: unknown };
    return {
      ok: false,
      status: res.status,
      code: typeof body.code === "string" ? body.code : null,
      message: typeof body.error === "string" ? body.error : "The file did not arrive. Try again.",
    };
  }
  const total = Number(res.headers.get("content-length")) || 0;
  const reader = res.body?.getReader();
  if (!reader) return { ok: true, bytes: new Uint8Array(await res.arrayBuffer()) };
  const parts: Uint8Array[] = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.byteLength;
    progress(total > 0 ? got / total : null);
  }
  const bytes = new Uint8Array(got);
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.byteLength;
  }
  return { ok: true, bytes };
}

/** Asks for a send's password; null when the person gives up. */
function askPassword(name: string): Promise<string | null> {
  const input = h("input", { cls: "menu-dialog-input", attrs: { type: "password", autocomplete: "off", "aria-label": "Password" } });
  return showDialog<string>({
    title: "Password",
    okLabel: "Open",
    body: [h("p", { cls: "menu-dialog-text", text: `“${name}” is protected by a password.` }), input],
    check: () => (input.value === "" ? { error: "Enter the password.", focus: input } : { value: input.value }),
  });
}

/** Opens the send's file in the editor, as a drawing of its own, with the look its chip named (when there is one). */
async function openSend(token: string, look: string | null, ctx: AppContext): Promise<void> {
  // the parameters go from the address bar at once: a reload then opens the editor as it is, not the link again
  dropParams("send", "look");
  if (!TOKEN.test(token)) {
    toast("This link has gone.");
    return;
  }
  let facts: { name: string; password: boolean };
  try {
    const res = await fetch(`/api/send/${token}`, { credentials: "same-origin", headers: { "X-Requested-With": "openvwx" } });
    if (!res.ok) {
      toast("This link has gone.");
      return;
    }
    facts = (await res.json()) as { name: string; password: boolean };
  } catch {
    toast("The Rodeo server could not be reached.");
    return;
  }

  const abort = new AbortController();
  let password = "";
  for (;;) {
    const done = showLoading(`Fetching ${facts.name}…`, () => abort.abort());
    let got: Got;
    try {
      got = await fetchSend(token, password, (fraction) => {
        done.progress(fraction);
      }, abort.signal);
    } catch (err) {
      if ((err as { name?: unknown }).name === "AbortError") return;
      toast(`Could not open the file: ${err instanceof Error ? err.message : String(err)}`);
      return;
    } finally {
      done();
    }
    if (got.ok) {
      // a file that will not open has already said why (the opener's own message): nothing is added here
      const opened = await ctx.openAnyFile(new Blob([got.bytes as Uint8Array<ArrayBuffer>]), facts.name);
      if (!opened) return;
      if (look !== null && LOOKS.some((l) => l.id === look)) await setLook(look as LookId);
      return;
    }
    // a password asked for, then given again: the person is asked until the right one, or gives up
    if (got.status === 401 || got.status === 403) {
      if (got.status === 403) toast("That password is wrong");
      const asked = await askPassword(facts.name);
      if (asked === null) return;
      password = asked;
      continue;
    }
    toast(got.message);
    return;
  }
}

registerUrlHandler("send", (token, params, ctx) => {
  void openSend(token, params.get("look"), ctx);
});
