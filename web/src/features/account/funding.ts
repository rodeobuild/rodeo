// Help > Support Rodeo… and the start hub's Donate link: one line and the donation links the
// server holds. No goal or total is shown: the ask is open. Kept low-key: it opens only when asked
// for, and only where the server has donation links.

import { h } from "../../app/dom.ts";
import { currentUser } from "../../platform/api.ts";
import { config } from "./config.ts";
import { footButton, openModal, type Modal } from "./dialog.ts";
import { isWebUrl } from "./format.ts";
import { openSupporterDialog } from "./supporter.ts";

export function openFundingDialog(): void {
  const cfg = config();
  const funding = cfg?.funding;
  if (!cfg || !funding) return;
  let modal: Modal | null = null;

  const body: Node[] = [h("p", { cls: "acct-lead", text: "If Rodeo is useful to you, you can chip in toward its running costs." })];

  const links = funding.links
    .filter((l) => isWebUrl(l.url))
    .map((l, i) => h("a", { cls: i === 0 ? "btn primary" : "btn", text: l.label, attrs: { href: l.url, target: "_blank", rel: "noopener" } }));
  if (links.length) body.push(h("div", { cls: "acct-links" }, ...links));

  const actions = [footButton("Close", false, () => modal?.close())];
  // Rodeo Plus also pays for the hosting, so it is offered here too, quietly
  if (cfg.billing && currentUser()?.plan !== "supporter") {
    actions.unshift(
      footButton("Rodeo Plus…", false, () => {
        modal?.close();
        openSupporterDialog();
      }),
    );
  }
  modal = openModal({ title: "Support Rodeo", body, actions });
}
