// Checks the other-drawings part of the worker bootstrap under Node. Run from web/:
//   npx tsx src/features/plugins/drawings.check.ts
// The generated worker source runs in a fresh V8 context with a stand-in for the worker's `self`,
// so the openvwx object it builds can be called here: each call's message to the host is read back,
// and the host's reply is sent in to settle it. Checked: a plug-in's openvwx gets no drawing or
// drawings; the agents' gets both, frozen; openvwx.drawing(name).doc / .edit calls go to the host as
// "drawing.call" with the drawing's name and the method; a host error reaches the caller.
// Not checked: the host side (scriptCall in tools.ts). tools.ts imports the editor's browser modules,
// which Node cannot load without a bundler, so that side is only checked by tsc and by reading.

import { runInNewContext } from "node:vm";
import { PLUGIN_API, workerSource, type WorkerApi } from "./bootstrap.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

type Call = (...args: unknown[]) => Promise<unknown>;

interface Api {
  readonly doc: Record<string, Call>;
  readonly edit: Record<string, Call> & { batch: Call };
  readonly drawings?: Call;
  readonly drawing?: (name: string) => { readonly doc: Record<string, Call>; readonly edit: Record<string, Call> & { batch: Call } };
}

interface Message {
  readonly type: string;
  readonly id?: number;
  readonly method?: string;
  readonly args?: unknown[];
}

interface Harness {
  readonly ov: Api;
  readonly posted: Message[];
  /** the host's answer to the call with this id */
  reply(id: number, ok: boolean, value?: unknown, error?: { name: string; message: string }): void;
}

/** The worker source for `api`, run in a fresh context: its openvwx and every message it posts. */
function load(api: WorkerApi): Harness {
  const posted: Message[] = [];
  const self: Record<string, unknown> = {
    location: { href: "blob:check" },
    postMessage: (m: Message) => posted.push(m),
    addEventListener: () => undefined,
  };
  const quiet = (): void => undefined;
  const console = { log: quiet, info: quiet, debug: quiet, warn: quiet, error: quiet };
  runInNewContext(workerSource(null, api).source, { self, console });
  const ov = self.openvwx as unknown as Api;
  return {
    ov,
    posted,
    reply(id, ok, value, error) {
      const onmessage = self.onmessage as (e: { data: unknown }) => void;
      onmessage({ data: { type: "reply", id, ok, value, error } });
    },
  };
}

/** The last call the worker posted while `act` ran, and the promise act returned. */
function callAfter(h: Harness, act: () => Promise<unknown> | undefined): { msg: Message | undefined; result: Promise<unknown> | undefined } {
  const before = h.posted.length;
  const result = act();
  const fresh = h.posted.slice(before).filter((m) => m.type === "call");
  return { msg: fresh[fresh.length - 1], result };
}

const WITH_DRAWINGS: WorkerApi = { ...PLUGIN_API, drawings: true };

async function main(): Promise<void> {
  const plugin = load(PLUGIN_API);
  const agent = load(WITH_DRAWINGS);
  const explicitFalse = load({ ...PLUGIN_API, drawings: false });

  // 1. the generated source: no placeholder left, and the plug-in's openvwx is unchanged
  for (const [label, api] of [
    ["plug-in", PLUGIN_API],
    ["agent", WITH_DRAWINGS],
  ] as const) {
    const src = workerSource(null, api).source;
    check(!src.includes("__OV_"), `${label} source has no placeholder left`);
  }
  const pluginKeys = Object.keys(plugin.ov).sort();
  check(!("drawing" in plugin.ov) && !("drawings" in plugin.ov), `plug-in openvwx has no drawing or drawings (${pluginKeys.join(", ")})`);
  check(Object.isFrozen(plugin.ov), "plug-in openvwx is frozen");
  check(
    JSON.stringify(Object.keys(explicitFalse.ov).sort()) === JSON.stringify(pluginKeys),
    "drawings: false gives the same openvwx keys as the plug-in API",
  );

  // 2. the agents' openvwx: the same keys as the plug-in's, plus drawing and drawings
  const agentKeys = Object.keys(agent.ov).sort();
  const extra = agentKeys.filter((k) => !pluginKeys.includes(k));
  check(JSON.stringify(extra) === JSON.stringify(["drawing", "drawings"]), `agent openvwx adds exactly drawing and drawings (got ${extra.join(", ") || "nothing"})`);
  check(Object.isFrozen(agent.ov), "agent openvwx is frozen");
  check(typeof agent.ov.drawings === "function" && typeof agent.ov.drawing === "function", "agent openvwx has drawings() and drawing(name) as functions");

  // 3. drawings() asks the host for the list
  const listCall = callAfter(agent, () => agent.ov.drawings?.()).msg;
  check(listCall?.method === "drawings" && Array.isArray(listCall.args) && listCall.args.length === 0, "openvwx.drawings() posts method drawings with no arguments");

  // 4. reads and edits of another drawing go as drawing.call, with its name
  const site = agent.ov.drawing?.("Site.vwx");
  const layersCall = callAfter(agent, () => site?.doc.layers()).msg;
  check(
    layersCall?.method === "drawing.call" && JSON.stringify(layersCall.args) === JSON.stringify(["Site.vwx", "doc.layers", []]),
    `openvwx.drawing("Site.vwx").doc.layers() posts drawing.call ["Site.vwx", "doc.layers", []] (got ${JSON.stringify(layersCall?.args)})`,
  );
  const objectsCall = callAfter(agent, () => site?.doc.objects(1, "x")).msg;
  check(
    JSON.stringify(objectsCall?.args) === JSON.stringify(["Site.vwx", "doc.objects", [1, "x"]]),
    `doc read arguments are passed on in order (got ${JSON.stringify(objectsCall?.args)})`,
  );
  const editCall = callAfter(agent, () => site?.edit.addObject(5)).msg;
  check(
    editCall?.method === "drawing.call" && JSON.stringify(editCall.args) === JSON.stringify(["Site.vwx", "edit.addObject", [5]]),
    `openvwx.drawing(name).edit.addObject(5) posts drawing.call ["Site.vwx", "edit.addObject", [5]] (got ${JSON.stringify(editCall?.args)})`,
  );
  const batchCall = callAfter(agent, () => site?.edit.batch([["setText", 1, "a"]])).msg;
  check(
    JSON.stringify(batchCall?.args) === JSON.stringify(["Site.vwx", "edit.batch", [[["setText", 1, "a"]]]]),
    `drawing(name).edit.batch(steps) posts the steps as one batch (got ${JSON.stringify(batchCall?.args)})`,
  );

  // 5. the host's answer comes back to the caller; a host error is raised in the script
  const other = agent.ov.drawing?.("Plan.vwx");
  const ok = callAfter(agent, () => other?.doc.layers());
  agent.reply(ok.msg?.id ?? -1, true, [1, 2]);
  const okValue = await ok.result;
  check(JSON.stringify(okValue) === "[1,2]", "a read's answer from the host reaches the script");

  const err = callAfter(agent, () => other?.edit.setText(1, "b"));
  agent.reply(err.msg?.id ?? -1, false, undefined, { name: "Error", message: "Plan.vwx can't be changed while it is behind: a live cloud drawing" });
  let raised = "";
  try {
    await err.result;
  } catch (e) {
    // the error is rebuilt in the worker's realm, so it is not instanceof Error here: read its message
    raised = String((e as { message?: unknown }).message ?? e);
  }
  check(raised.includes("can't be changed while it is behind"), `a host refusal is raised in the script (got "${raised}")`);

  // 6. the plug-in's own edit.batch still goes to the host as before
  const plain = callAfter(plugin, () => plugin.ov.edit.batch([["setText", 1, "a"]])).msg;
  check(plain?.method === "edit.batch", `a plug-in's edit.batch still posts edit.batch (got ${plain?.method})`);
  const plainDoc = callAfter(plugin, () => plugin.ov.doc.layers()).msg;
  check(plainDoc?.method === "doc.layers", `a plug-in's doc.layers still posts doc.layers (got ${plainDoc?.method})`);

  console.log(`\n${failures === 0 ? "all checks passed" : `${failures} FAIL`}`);
  if (failures > 0) process.exit(1);
}

await main();
