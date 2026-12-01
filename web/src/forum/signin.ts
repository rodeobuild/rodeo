// The sign-in dialog: a button per sign-in provider the server has, and an email link when it sends them.

import { api } from "./api.ts";
import { el, msg, openDialog } from "./dom.ts";
import { session } from "./session.ts";

const PROVIDER_NAMES: Record<string, string> = { google: "Google", microsoft: "Microsoft", github: "GitHub" };

/** The address as the reader sees it now, to come back to after signing in. */
function currentAddress(): string {
  return `${location.pathname}${location.search}${location.hash}`;
}

export function openSignIn(redirect: string = currentAddress()): void {
  const auth = session.state?.auth;
  const providers = auth?.oauth ?? [];
  const email = auth?.email === true;
  const box = el("div", { class: "f-signin" });
  const note = el("p", { class: "f-note", role: "status" });

  for (const provider of providers) {
    box.append(
      el(
        "a",
        { class: "btn quiet f-provider", href: `/api/auth/oauth/${provider}?redirect=${encodeURIComponent(redirect)}&from=other` },
        `Continue with ${PROVIDER_NAMES[provider] ?? provider}`,
      ),
    );
  }
  if (email) {
    const input = el("input", { class: "f-input", type: "email", name: "email", placeholder: "Email", autocomplete: "email", required: true, "aria-label": "Email" });
    const submit = el("button", { class: "btn primary", type: "submit" }, "Email me a link");
    const form = el("form", { class: "f-email" }, input, submit);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      submit.disabled = true;
      note.classList.remove("is-error");
      note.textContent = "";
      api("POST", "/api/auth/email", { email: input.value.trim(), redirect, from: "other" }).then(
        () => {
          note.textContent = "Check your email for the link.";
        },
        (err: unknown) => {
          note.classList.add("is-error");
          note.textContent = msg(err);
        },
      ).finally(() => {
        submit.disabled = false;
      });
    });
    box.append(form);
  } else if (providers.length === 0) {
    note.textContent = "Sign-in is not set up here.";
  }
  box.append(note);
  openDialog({ title: "Sign in or join", body: [box] });
}
