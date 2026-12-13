// The welcome credit a new account gets, as the editor says it on screen: the Agents panel's
// signed-out state and the start screen's free-account block. The amount is the server's today
// (ServerConfig.welcomeCredit, server/src/welcome.ts), in the credit's own currency, and nothing is
// said when it is 0: the server's credit is off, the admin set none, or today's grants are used up.
// It is not a promise of a free run, since a run can cost more than the credit.

import type { ServerConfig } from "../../platform/protocol.ts";
import { formatCredit } from "./credit.ts";

/** The welcome credit a new account gets now, in the credit's currency; 0 when none is given. */
export function welcomeAmount(cfg: ServerConfig | null): number {
  return cfg?.credit && (cfg.welcomeCredit ?? 0) > 0 ? (cfg.welcomeCredit ?? 0) : 0;
}

/** The amount in words, "£1.00", for the screens; null when new accounts get none now. */
export function welcomeText(cfg: ServerConfig | null): string | null {
  const amount = welcomeAmount(cfg);
  return amount > 0 && cfg?.credit ? formatCredit(amount, cfg.credit.currency) : null;
}

/** The Agents panel's line: "£1.00 of AI credit when you join.", or null when there is none to say. */
export function welcomeLine(cfg: ServerConfig | null): string | null {
  const text = welcomeText(cfg);
  return text === null ? null : `${text} of AI credit when you join.`;
}
