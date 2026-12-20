// A stand-in for the Rodeo server, for working on the Agents panel with no model and no credit.
// It answers /api/config and /api/me as a signed-in account and streams scripted answers from
// /api/ai/chat: thinking, text, and tool calls, which the editor then really runs in the open
// drawing. It listens on 8080, where the dev editor sends /api (vite.config.ts), so:
//
//   node scripts/agents-check/server.mjs      (and, beside it, npm run dev)
//
// then ask the agent in the editor. What it answers is picked by words in the message
// (scenarios.mjs, read again on every request, so it can be edited while this runs): "build a
// house" builds one and looks round it, "raise the walls" asks you to select them, "take me
// round" moves the camera, anything else reads the drawing and answers. SPEED=3 streams three
// times as fast; CREDIT=1 sells the agents by credit; SIGNED_OUT=1 has nobody signed in.
// checks.cjs drives the editor through these with Playwright and checks what the chat does.

import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const PORT = Number(process.env.PORT ?? 8080);
const SPEED = Number(process.env.SPEED ?? 1);
const here = import.meta.dirname;

const limits = { files: 0, bytes: 5e9, versions: 0, shareLinks: true };
const config = {
  version: "fake",
  auth: { email: true, oauth: [] },
  billing: false,
  collab: false,
  drives: { google: null, microsoft: null },
  funding: null,
  sponsor: null,
  announcements: [],
  plans: { free: limits, supporter: { ...limits, monthly: "£8", yearly: "£80" } },
  ai: { planner: "anthropic/claude-opus-5.5", worker: "anthropic/claude-haiku-5.5", models: [], credit: process.env.CREDIT ? { currency: "gbp", hold: 0.25, packs: [5, 10, 20], markup: 1.3, plusMarkup: 1.15 } : null },
  credit: null,
  render: null,
  voice: null,
  image: null,
};
const user = { id: "u1", email: "sam@example.com", name: "Sam", avatarUrl: null, plan: "free", supporterUntil: null, usage: { files: 0, bytes: 0 }, limits, admin: false, aiCredit: process.env.CREDIT ? 12.4 : null };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms / SPEED));

function json(res, status, body) {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

async function body(req) {
  const parts = [];
  for await (const c of req) parts.push(c);
  return Buffer.concat(parts).toString("utf8");
}

const textOf = (m) => (typeof m.content === "string" ? m.content : (m.content ?? []).filter((p) => p.type === "text").map((p) => p.text).join("\n"));

async function chat(req, res) {
  const { messages, model } = JSON.parse(await body(req));
  // the user's last real message (not the pictures handed back after tools), and the steps taken since
  let at = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === "user" && !textOf(messages[i]).startsWith("Pictures from the tools above:")) {
      at = i;
      break;
    }
  }
  const asked = at >= 0 ? textOf(messages[at]) : "";
  const since = messages.slice(at + 1);
  const step = since.filter((m) => m.role === "assistant").length;
  const { pick } = await import(`${pathToFileURL(resolve(here, "scenarios.mjs")).href}?t=${Date.now()}`);
  const isWorker = !messages[0]?.content?.toString().includes("## Subagents") && messages[0]?.role === "system" && textOf(messages[0]).startsWith("You are a subagent");
  const plan = pick({ asked, step, since, messages, model, isWorker, textOf });

  res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache", Connection: "keep-alive" });
  const send = (delta, extra = {}) => res.write(`data: ${JSON.stringify({ choices: [{ delta, ...extra }] })}\n\n`);
  let gone = false;
  req.on("close", () => (gone = true));
  await sleep(plan.wait ?? 500);
  if (plan.think) {
    for (const piece of plan.think.match(/\S+\s*/g) ?? []) {
      if (gone) return;
      send({ reasoning: piece });
      await sleep(28);
    }
    await sleep(200);
  }
  if (plan.say) {
    for (const piece of plan.say.match(/\S+\s*|\n+/g) ?? []) {
      if (gone) return;
      send({ content: piece });
      await sleep(plan.fast ? 8 : 26);
    }
  }
  const calls = plan.calls ?? [];
  for (let i = 0; i < calls.length; i++) {
    const c = calls[i];
    const args = JSON.stringify(c.args ?? {});
    // as the Rodeo server shows a call being written
    send({ tool_input: { index: i, name: c.name } });
    for (let k = 0; k < args.length; k += 24) {
      if (gone) return;
      send({ tool_input: { index: i, json: args.slice(k, k + 24) } });
      await sleep(args.length > 400 ? 12 : 30);
    }
  }
  for (let i = 0; i < calls.length; i++) {
    send({ tool_calls: [{ index: i, id: `call_${Date.now().toString(36)}_${step}_${i}`, function: { name: calls[i].name, arguments: JSON.stringify(calls[i].args ?? {}) } }] });
  }
  res.write(`data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: calls.length ? "tool_calls" : "stop" }], usage: { prompt_tokens: 5200 + step * 900, completion_tokens: 240, cost: 0.012 } })}\n\n`);
  if (process.env.CREDIT) res.write(`data: ${JSON.stringify({ rodeo: { charged: 0.02, balance: 12.4 - 0.02 * (step + 1) } })}\n\n`);
  res.write("data: [DONE]\n\n");
  res.end();
}

createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://x");
  const p = url.pathname;
  if (p === "/api/config") return json(res, 200, config);
  if (p === "/api/me") return json(res, 200, process.env.SIGNED_OUT ? { user: null } : { user });
  if (p === "/api/ai/chat" && req.method === "POST") return void chat(req, res).catch((err) => {
    console.error(err);
    if (!res.headersSent) json(res, 500, { error: String(err) });
    else res.end();
  });
  if (p === "/api/learn/search") return json(res, 200, { results: [] });
  json(res, 404, { error: "not in the fake server" });
}).listen(PORT, () => console.log(`fake Rodeo server on :${PORT}`));
