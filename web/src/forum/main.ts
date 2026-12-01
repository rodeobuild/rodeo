// The forum's script (forum.html). The pages read without it; this adds what a signed-in member can do:
// the account menu, sign-in, posting, editing, liking, reporting, watching, the team's tools, and the
// theme switch. Member text is only ever put on the page as text (see dom.ts).

import { api } from "./api.ts";
import { renderAccount, openRename, signOut } from "./account.ts";
import { msg, toast } from "./dom.ts";
import { mountReply, mountTopic } from "./composer.ts";
import { openSignIn } from "./signin.ts";
import { postAction, setWatch } from "./posts.ts";
import { loadReports, resolveReport } from "./reports.ts";
import { session, topicOnPage } from "./session.ts";
import { refreshTimes } from "./time.ts";
import type { ForumState } from "./protocol.ts";

/** What a signed-out reader is sent to sign in for. */
const SIGNED_IN_ONLY = new Set(["like", "quote", "report"]);

// ---- theme: the switch in the header, remembered for the next visit ----

function initTheme(): void {
  const apply = (theme: "light" | "dark"): void => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "light" ? "#f3f3f1" : "#0b0c0e");
  };
  apply(document.documentElement.dataset.theme === "light" ? "light" : "dark");
  document.getElementById("theme")?.addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "light" ? "dark" : "light";
    apply(next);
    try {
      localStorage.setItem("rodeo.site.theme", next);
    } catch {
      // storage blocked: the theme lasts for this visit
    }
  });
}

// ---- the linked-to post: #p-<id> gets is-target ----

function markTarget(): void {
  document.querySelectorAll(".f-post.is-target").forEach((p) => p.classList.remove("is-target"));
  const match = /^#p-([0-9]{1,15})$/.exec(location.hash);
  if (!match) return;
  const post = document.getElementById(`p-${match[1]}`);
  if (post && post.classList.contains("f-post")) post.classList.add("is-target");
}

/** After signing in the address carries signed-in=1; it is taken out of the address again. */
function dropSignedInMark(): void {
  const url = new URL(location.href);
  if (!url.searchParams.has("signed-in")) return;
  url.searchParams.delete("signed-in");
  history.replaceState(history.state, "", `${url.pathname}${url.search}${url.hash}`);
}

// ---- what the signed-in person may use ----

function reveal(elements: Iterable<HTMLElement>, show: boolean): void {
  if (!show) return;
  for (const e of elements) e.hidden = false;
}

function applyState(state: ForumState): void {
  const user = state.user;
  const admin = user?.admin === true;
  const root = document.documentElement;
  root.classList.toggle("is-signed-in", user !== null);
  root.classList.toggle("is-admin", admin);
  renderAccount(state);

  reveal(document.querySelectorAll<HTMLElement>("[data-signed]"), user !== null);
  reveal(document.querySelectorAll<HTMLElement>("[data-admin]"), admin);

  if (user) {
    document.querySelectorAll<HTMLElement>("[data-own]").forEach((e) => {
      // the team's reach is over posts; a name is changed only by the person whose name it is
      const theirs = e.dataset.own === user.id;
      if (theirs || (admin && e.dataset.action !== "rename")) e.hidden = false;
    });
    // a post's edit and delete are the team's on every post, even one whose author has left
    reveal(document.querySelectorAll<HTMLElement>('.f-post [data-action="edit"], .f-post [data-action="delete"]'), admin);

    const topicAuthor = document.querySelector<HTMLElement>(".f-page[data-topic]")?.dataset.author;
    reveal(document.querySelectorAll<HTMLElement>("[data-topic-own]"), admin || topicAuthor === user.id);

    // a person's own posts have no report button
    document.querySelectorAll<HTMLElement>(".f-post[data-author]").forEach((post) => {
      if (post.dataset.author !== user.id) return;
      const report = post.querySelector<HTMLElement>('[data-action="report"]');
      if (report) report.hidden = true;
    });
  }

  document.querySelectorAll<HTMLElement>('[data-action="watch"]').forEach((btn) => {
    if (!user) return;
    btn.hidden = false;
    setWatch(btn, state.watching);
  });

  for (const id of state.liked) {
    document.querySelector<HTMLElement>(`.f-post[data-post="${id}"] [data-action="like"]`)?.setAttribute("aria-pressed", "true");
  }

  if (user) {
    document.querySelectorAll<HTMLElement>("[data-composer]").forEach((host) => {
      if (host.hasAttribute("data-admin") && !admin) return;
      if (host.dataset.composer === "reply") {
        const topic = topicOnPage();
        if (topic !== null) mountReply(host, topic);
      } else if (host.dataset.composer === "topic") {
        mountTopic(host);
      }
    });
  }
}

// ---- clicks: every button the server marked with data-action ----

async function onClick(e: MouseEvent): Promise<void> {
  if (!(e.target instanceof Element)) return;
  const control = e.target.closest<HTMLElement>("[data-action]");
  if (!control) return;
  const action = control.dataset.action ?? "";
  const user = session.state?.user ?? null;

  switch (action) {
    case "signin":
      e.preventDefault();
      openSignIn();
      return;
    case "new":
      // signed in: the link just goes; signed out: sign in, then come back to the new topic's form
      if (!user) {
        e.preventDefault();
        openSignIn(control.getAttribute("href") ?? undefined);
      }
      return;
    case "signout":
      e.preventDefault();
      void signOut();
      return;
    case "rename":
      e.preventDefault();
      openRename();
      return;
    case "resolve":
      e.preventDefault();
      void resolveReport(control);
      return;
    case "cancel":
      // the composer's own Cancel handles it
      return;
    default:
      break;
  }
  if (!user && SIGNED_IN_ONLY.has(action)) {
    e.preventDefault();
    openSignIn();
    return;
  }
  postAction(action, control);
}

async function start(): Promise<void> {
  initTheme();
  dropSignedInMark();
  markTarget();
  window.addEventListener("hashchange", markTarget);
  document.addEventListener("click", (e) => void onClick(e));
  refreshTimes();
  window.setInterval(() => refreshTimes(), 60_000);

  let state: ForumState | null = null;
  const topic = topicOnPage();
  try {
    state = await api<ForumState>("GET", `/api/forum/state${topic !== null ? `?topic=${topic}` : ""}`);
  } catch (e) {
    toast(msg(e), true);
  }
  if (state) {
    session.state = state;
    applyState(state);
  }
  const reports = document.querySelector<HTMLElement>("[data-reports]");
  if (reports) void loadReports(reports);
}

void start();
