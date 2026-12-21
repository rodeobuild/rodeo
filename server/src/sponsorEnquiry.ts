// Sponsor enquiries sent from inside Rodeo (web/src/features/account/enquire.ts): POST /api/sponsor/enquiry
// takes what a visitor wrote in the dialog and emails it to the server's enquiry address
// (sponsorContactNow, from SPONSOR_CONTACT or the admin's setting), with the visitor's address as
// Reply-To, so a reply goes straight to them. Signed in or not; rate limited by address (five an hour).
// Nothing is kept on the server: the message is only sent. A filled-in `website` field, which only
// form-filling bots reach, is dropped quietly, as feedback's is.

import type { Hono } from "hono";
import { allowed, clientIp, currentUser, normalizeEmail } from "./auth.ts";
import { readJson } from "./http.ts";
import { sendMessage } from "./mail.ts";
import { sponsorContactNow } from "./settings.ts";
import { cleanBody, cleanLine, fail, HOUR, nowIso } from "./util.ts";

const MAX_MESSAGE = 4000;
const MAX_COMPANY = 120;
/** the message is at least this many characters: shorter ones are a click, not an enquiry */
const MIN_MESSAGE = 10;
/** the same test as enquiryWay (format.ts): an address to write to, not a web address */
const ADDRESS = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;

const WHERE: Record<string, string> = { start: "the start screen", bar: "the guest bar" };

export function registerSponsorEnquiry(app: Hono): void {
  app.post("/api/sponsor/enquiry", async (c) => {
    const body = await readJson(c, 16 * 1024);
    if (!allowed(`sponsor:${clientIp(c)}`, 5, HOUR)) fail(429, "That's a lot of messages in an hour. Try again later.", "rate_limited");
    // a field people never see, which form-filling bots fill: their enquiry is dropped quietly
    if (cleanLine(body.website, 10)) return c.json({ ok: true }, 201);

    const email = normalizeEmail(body.email);
    if (!email) fail(400, "Enter a valid email address", "bad_email");
    const message = cleanBody(body.message, MAX_MESSAGE);
    if (message.length < MIN_MESSAGE) fail(400, "Write a few words first", "bad_message");
    const company = cleanLine(body.company, MAX_COMPANY);
    const from = typeof body.from === "string" && WHERE[body.from] ? WHERE[body.from] : "other";

    // the address the server writes to: a web address, or none, is not one to mail
    const contact = sponsorContactNow();
    if (!contact || !ADDRESS.test(contact)) fail(404, "Sponsor enquiries are not taken here", "not_found");

    const user = currentUser(c);
    const lines = [message, "", `From: ${email}`];
    if (company) lines.push(`Company: ${company}`);
    if (user) lines.push(`Account: ${user.email || user.id}`);
    lines.push(`Asked from: ${from}`, `Sent: ${nowIso()}`);
    try {
      await sendMessage({ to: contact, subject: `Sponsoring Rodeo: ${company || email}`, text: lines.join("\n"), replyTo: email });
    } catch (err) {
      console.error("[sponsor] an enquiry could not be sent:", err instanceof Error ? err.message : err);
      fail(502, "It didn't send. Try again in a minute.", "mail_failed");
    }
    return c.json({ ok: true }, 201);
  });
}
