// Checks how a chat request waits out a server that has gone (a restart for a deploy). Run from web/:
//   npx tsx src/features/agents/llm.check.ts
// fetch is stubbed: /api/ai/chat and /api/health each answer from a script, and the waits are
// shortened through reconnectTiming. Exits 1 when any check fails.

import { complete, ModelError, reconnectTiming, type Completion, type StreamHandlers } from "./llm.ts";

let failures = 0;
function check(ok: boolean, what: string, detail = ""): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
}

type Reply = (init: RequestInit) => Promise<Response>;

const encoder = new TextEncoder();
const line = (obj: unknown): Uint8Array => encoder.encode(`data: ${JSON.stringify(obj)}\n\n`);
const delta = (content: string): Uint8Array => line({ choices: [{ delta: { content } }] });
const DONE = encoder.encode("data: [DONE]\n\n");

/** an answer that streams the given pieces and ends */
const sse = (...pieces: string[]): Reply => async () =>
  new Response(
    new ReadableStream({
      start(c) {
        for (const p of pieces) c.enqueue(delta(p));
        c.enqueue(line({ choices: [{ delta: {}, finish_reason: "stop" }] }));
        c.enqueue(DONE);
        c.close();
      },
    }),
    { status: 200, headers: { "Content-Type": "text/event-stream" } },
  );

/** an answer that streams one piece and then breaks off */
const breaks = (piece: string): Reply => async () =>
  new Response(
    new ReadableStream({
      start(c) {
        c.enqueue(delta(piece));
      },
      pull(c) {
        c.error(new TypeError("network error"));
      },
    }),
    { status: 200, headers: { "Content-Type": "text/event-stream" } },
  );

const unreachable: Reply = async () => {
  throw new TypeError("Failed to fetch");
};
const hangs: Reply = (init) =>
  new Promise<Response>((_, reject) => {
    init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true });
  });
const status = (code: number, body: string, type = "application/json"): Reply => async () => new Response(body, { status: code, headers: { "Content-Type": type } });
const up: Reply = async () => new Response(JSON.stringify({ ok: true, version: "check" }), { status: 200, headers: { "Content-Type": "application/json" } });
const gatewayPage = (code: number): Reply => status(code, `<html><head><title>${code} Bad Gateway</title></head><body>gateway</body></html>`, "text/html");

let chatReplies: Reply[] = [];
let healthReplies: Reply[] = [];
let healthDefault: Reply = up;
let chatCalls = 0;
let healthCalls = 0;

globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input);
  if (url.endsWith("/api/health")) {
    healthCalls++;
    const r = healthReplies.shift() ?? healthDefault;
    return r(init ?? {});
  }
  if (url.endsWith("/api/ai/chat")) {
    chatCalls++;
    const r = chatReplies.shift() ?? unreachable;
    return r(init ?? {});
  }
  throw new Error(`unexpected request to ${url}`);
}) as typeof fetch;

function reset(replies: Reply[], health: Reply[] = [], healthAlways: Reply = up, windowMs = 10_000): void {
  chatReplies = [...replies];
  healthReplies = [...health];
  healthDefault = healthAlways;
  chatCalls = 0;
  healthCalls = 0;
  reconnectTiming.windowMs = windowMs;
  reconnectTiming.probeMs = 2000;
  reconnectTiming.waits = [10, 20, 40, 80];
}

/** the handlers a panel would have: what shows, what the reconnect events and restarts did */
function listener(): { on: StreamHandlers; shown: () => string; reconnects: boolean[]; restarts: () => number } {
  let text = "";
  let restarts = 0;
  const reconnects: boolean[] = [];
  return {
    on: {
      text: (d) => (text += d),
      restart: () => {
        restarts++;
        text = "";
      },
      reconnecting: (on) => reconnects.push(on),
    },
    shown: () => text,
    reconnects,
    restarts: () => restarts,
  };
}

const request = { model: "anthropic/test", messages: [{ role: "user", content: "hi" }] } as const;

async function outcome(p: Promise<Completion>): Promise<{ ok: true; value: Completion } | { ok: false; error: unknown }> {
  try {
    return { ok: true, value: await p };
  } catch (error) {
    return { ok: false, error };
  }
}

(async () => {
  // (a) the chat is unreachable twice, the health check fails once, then the server answers
  {
    reset([unreachable, unreachable, sse("Hi")], [unreachable]);
    const l = listener();
    const r = await outcome(complete(request, l.on, new AbortController().signal));
    check(r.ok && r.value.content === "Hi", "(a) the request resolves with the answer once the server is back", r.ok ? r.value.content : String(r.error));
    check(JSON.stringify(l.reconnects) === "[true,false]", "(a) reconnecting goes true once, then false once", JSON.stringify(l.reconnects));
    check(chatCalls === 3 && healthCalls >= 2, "(a) the chat was tried three times and the health checked", `chat ${chatCalls}, health ${healthCalls}`);
    check(l.shown() === "Hi", "(a) the answer is shown once", l.shown());
  }

  // (b) the stream breaks off once after a piece of the answer: asked again, what showed is taken away
  {
    reset([breaks("Hel"), sse("Hello there")]);
    const l = listener();
    const r = await outcome(complete(request, l.on, new AbortController().signal));
    check(r.ok && r.value.content === "Hello there", "(b) the broken answer is asked again and resolves whole", r.ok ? r.value.content : String(r.error));
    check(l.restarts() === 1, "(b) restart is called once", `${l.restarts()} calls`);
    check(l.shown() === "Hello there", "(b) the final text is not doubled", JSON.stringify(l.shown()));
    check(JSON.stringify(l.reconnects) === "[true,false]", "(b) reconnecting goes true once, then false once", JSON.stringify(l.reconnects));
  }

  // (c) the server stays away past the window: the last error is thrown, as unreachable
  {
    reset([unreachable], [], unreachable, 60);
    const l = listener();
    const started = Date.now();
    const r = await outcome(complete(request, l.on, new AbortController().signal));
    const took = Date.now() - started;
    check(!r.ok && r.error instanceof ModelError && r.error.code === "unreachable", "(c) past the window the error is unreachable", r.ok ? "resolved" : String(r.error));
    check(took < 2000, "(c) gives up soon after the window", `${took} ms`);
    check(JSON.stringify(l.reconnects) === "[true,false]", "(c) reconnecting is cleared when the request gives up", JSON.stringify(l.reconnects));
  }

  // (d) stop during the wait: the wait ends at once with an AbortError
  {
    reset([unreachable], [hangs]);
    const l = listener();
    const ctl = new AbortController();
    const started = Date.now();
    const pending = outcome(complete(request, l.on, ctl.signal));
    setTimeout(() => ctl.abort(), 50);
    const r = await pending;
    const took = Date.now() - started;
    check(!r.ok && r.error instanceof DOMException && r.error.name === "AbortError", "(d) stop during the wait rejects with AbortError", r.ok ? "resolved" : String(r.error));
    check(took < 250, "(d) the stop ends the wait at once", `${took} ms`);
  }

  // (e) a busy provider's 429 is still tried exactly three times
  {
    reset([status(429, JSON.stringify({ error: "busy" })), status(429, JSON.stringify({ error: "busy" })), status(429, JSON.stringify({ error: "busy" }))]);
    const l = listener();
    const r = await outcome(complete(request, l.on, new AbortController().signal));
    check(!r.ok && r.error instanceof ModelError && r.error.status === 429, "(e) a 429 gives up with its status", r.ok ? "resolved" : String(r.error));
    check(chatCalls === 3, "(e) a 429 is tried exactly three times", `${chatCalls} tries`);
    check(healthCalls === 0 && l.reconnects.length === 0, "(e) a 429 does not wait for the health check");
  }

  // (f1) a 502 gateway page: coded gateway, and the health check is waited on
  {
    reset([gatewayPage(502)], [unreachable], unreachable, 60);
    const l = listener();
    const r = await outcome(complete(request, l.on, new AbortController().signal));
    check(!r.ok && r.error instanceof ModelError && r.error.code === "gateway" && r.error.status === 502, "(f) a 502 HTML page is coded gateway", r.ok ? "resolved" : String(r.error));
    check(healthCalls >= 1 && JSON.stringify(l.reconnects) === "[true,false]", "(f) the 502 waits for the health check", `health ${healthCalls}`);
  }

  // (f2) a 502 gateway page, then the server is back: the request is tried again and answers
  {
    reset([gatewayPage(502), sse("Back")], [unreachable, up]);
    const l = listener();
    const r = await outcome(complete(request, l.on, new AbortController().signal));
    check(r.ok && r.value.content === "Back", "(f) after a 502 the request is tried again once the health check answers", r.ok ? r.value.content : String(r.error));
  }

  // (g) the server answers its health check but the request keeps failing: asked again with pauses, a few times only
  {
    reset([], [], up, 60_000);
    const l = listener();
    const started = Date.now();
    const r = await outcome(complete(request, l.on, new AbortController().signal));
    const took = Date.now() - started;
    check(!r.ok && r.error instanceof ModelError && r.error.code === "unreachable", "(g) a request that keeps failing gives up", r.ok ? "resolved" : String(r.error));
    check(chatCalls === reconnectTiming.comebacks + 1, "(g) it is asked again only as often as the server comes back", `${chatCalls} requests`);
    // the pauses between the comebacks: 10 + 20 + 40 + 80 ms
    check(took >= 140, "(g) it waits between the tries rather than asking again at once", `${took} ms`);
  }

  console.log(failures ? `${failures} FAILED` : "all ok");
  process.exitCode = failures ? 1 : 0;
})();
