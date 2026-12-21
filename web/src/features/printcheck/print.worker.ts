// The worker the 3D print check runs in (run.ts starts it).

import { printCheck } from "@rodeo.build/agent/print3d";
import { withWasm } from "../../app/formatWasm.ts";
import type { CheckReply, CheckRequest } from "./run.ts";

// whether a solid is closed is read by the package's module; without it, by its TypeScript
const ready = withWasm(import("@rodeo.build/agent/wasm"), "agent").catch(() => undefined);

self.onmessage = async (e: MessageEvent<CheckRequest>) => {
  const { n, solids, limits } = e.data;
  await ready;
  let reply: CheckReply;
  try {
    reply = { n, result: printCheck(solids, limits) };
  } catch (err) {
    reply = { n, error: err instanceof Error ? err.message : String(err) };
  }
  self.postMessage(reply);
};
