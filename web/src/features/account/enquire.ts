// Asking about sponsoring Rodeo, from inside Rodeo: the open sponsor slot (the start screen's card,
// the guest bar's end) opens this dialog where the server has an email address for enquiries
// (ServerConfig.sponsorContact). The message goes to that address through the server
// (POST /api/sponsor/enquiry), with the sender's address to reply to. A web address for enquiries
// is a link instead, and opens as one.
//
// The dialog takes an address, a company (optional) and a message of a few words, and stays open
// while it sends (Send is off until the server answers). A sent enquiry is counted as taken
// (visits.ts countPrompt "slot", or "barslot" from the bar), then the dialog closes and a line says
// it went. The server's refusal is shown in the dialog, so it can be fixed there. A field people
// never see (`website`) is sent with what it holds: a form-filling robot fills it, and the server
// drops such an enquiry.

import { h } from "../../app/dom.ts";
import { errorMessage, toast } from "../../app/toast.ts";
import { countPrompt } from "../../app/visits.ts";
import { currentUser, json } from "../../platform/api.ts";
import { field, footButton, openModal, type Modal } from "./dialog.ts";

/** Where the enquiry was started: the start screen's card, or the guest bar. */
export type EnquiryFrom = "start" | "bar";

/** The same shape the sign-in dialog checks an address against. */
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** The fewest characters a message may have: fewer is a click, not an enquiry. */
const MIN_MESSAGE = 10;

/** Opens the enquiry dialog. */
export function openEnquiry(from: EnquiryFrom): void {
  let modal: Modal | null = null;

  const user = currentUser();
  const email = h("input", {
    cls: "acct-input",
    attrs: { type: "email", name: "email", autocomplete: "email", spellcheck: "false", placeholder: "you@example.com", maxlength: "254" },
  });
  // filled in when someone is signed in, so the message is what they write
  email.value = user?.email ?? "";
  const company = h("input", { cls: "acct-input", attrs: { type: "text", name: "company", autocomplete: "organization", maxlength: "120" } });
  const message = h("textarea", {
    cls: "acct-input acct-textarea",
    attrs: { name: "message", rows: "4", maxlength: "4000", placeholder: "What you'd like to show" },
  });
  // the honeypot: out of sight and out of the tab order, and empty for anyone who is not a robot
  const trap = h("input", { attrs: { type: "text", name: "website", tabindex: "-1", autocomplete: "off", "aria-hidden": "true" } });

  const sendBtn = footButton("Send", true, () => void submit());
  const submit = async (): Promise<void> => {
    const address = email.value.trim();
    const text = message.value.trim();
    if (!EMAIL.test(address)) {
      modal?.error("Enter your email");
      email.focus();
      return;
    }
    if (text.length < MIN_MESSAGE) {
      modal?.error("Write a few words first");
      message.focus();
      return;
    }
    sendBtn.disabled = true;
    try {
      await json("POST", "/sponsor/enquiry", { email: address, company: company.value.trim(), message: text, website: trap.value, from });
      countPrompt(from === "bar" ? "barslot" : "slot", "taken");
      modal?.close();
      toast("Sent. We'll reply by email", "info");
    } catch (err) {
      modal?.error(errorMessage(err));
      sendBtn.disabled = false;
    }
  };

  modal = openModal({
    title: "Sponsor Rodeo",
    body: [
      field("Email", email),
      field("Company (optional)", company),
      field("Message", message),
      h("div", { cls: "enquire-trap", attrs: { "aria-hidden": "true" } }, trap),
    ],
    actions: [footButton("Cancel", false, () => modal?.close()), sendBtn],
  });
  if (email.value) message.focus();
}
