// The forum's pages on the site (rodeo.build/forum), written here as HTML into the forum's template
// (web/forum.html, whose header, footer, styles and script are the build's): the list of topics, a
// category, a topic with its posts, a search, a member's page, and the frames the page's script fills
// (a new topic, the team's reports and files). A post's file is downloaded from here too. The pages are the same for everyone, so search engines read them
// as they are; the script (web/src/forum/main.ts) asks who is signed in and then shows what that
// person may do. Classes start f-; what the script acts on is marked with data- attributes.

import { randomBytes } from "node:crypto";
import type { Context, Hono } from "hono";
import { categoryById, categoryPath, FORUM_CATEGORIES, topicPath, TOPICS_PER_PAGE, userPath } from "../../web/src/forum/rules.ts";
import { allowed, clientIp } from "./auth.ts";
import { config } from "./config.ts";
import {
  excerptOf,
  fileFor,
  fileResponse,
  listTopics,
  memberById,
  nameOf,
  pagesOfTopic,
  postById,
  postPath,
  postsOf,
  renderPost,
  repliesBy,
  roleOf,
  topicById,
  topicsForSitemap,
  type PostRow,
  type TopicRow,
} from "./forum.ts";
import { unwatchByToken } from "./forumMail.ts";
import { describe, fillBlock, scriptJson } from "./guide.ts";
import { escapeHtml as esc } from "./markdown.ts";
import { devUrl, loadTemplate } from "./template.ts";
import { cleanLine, MINUTE } from "./util.ts";

const FORUM_NAME = "Rodeo Forum";
const TAGLINE = "Ask a question, share your work, and shape what Rodeo does next.";

/** One page: what goes in the template's head and main blocks. */
interface Page {
  /** the <title>, without the forum's name */
  readonly title: string;
  readonly description: string;
  /** the page's canonical address on the site, from its root */
  readonly path: string;
  readonly main: string;
  /** kept out of search engines: a search, a form, a page that is one person's */
  readonly noindex?: boolean;
  readonly jsonLd?: unknown;
  readonly status?: 200 | 403 | 404 | 429;
}

// ---- small pieces -------------------------------------------------------------------------------

const ICON = {
  pin: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 1.8 14.2 6.5l-2 .6-2.3 2.3.3 3-1.4 1.4L5.9 10.9 2.5 14.3l-.8-.8 3.4-3.4L2.2 7.2l1.4-1.4 3 .3 2.3-2.3z" fill="currentColor"/></svg>`,
  lock: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 7V5a3 3 0 0 1 6 0v2" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><rect x="3" y="7" width="10" height="7" rx="2" fill="currentColor"/></svg>`,
  check: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="m3 8.5 3.2 3.2L13 4.8" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  reply: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4.2c0-.9.8-1.7 1.7-1.7h7.6c.9 0 1.7.8 1.7 1.7v5.1c0 .9-.8 1.7-1.7 1.7H7.6l-3 2.5V11h-.4c-.9 0-1.7-.8-1.7-1.7z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>`,
  heart: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 13.4 2.9 8.5a3.1 3.1 0 0 1 4.4-4.4l.7.7.7-.7a3.1 3.1 0 0 1 4.4 4.4z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>`,
  plus: `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>`,
  search: `<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="m10.2 10.2 3.3 3.3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`,
} as const;

const DATE = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** A time, as its date; the script rewrites it as "3 hours ago" (data-rel) and keeps the date as its title. */
function timeHtml(iso: string): string {
  return `<time datetime="${esc(iso)}" data-rel>${esc(DATE.format(new Date(iso)))}</time>`;
}

/** A hue from 0 to 359 that is always the same for one id: the colour behind a member's initial. */
function hueOf(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 360;
  return h;
}

/** A member's picture: the one their sign-in gave, or their initial on their own colour. */
function avatarHtml(id: string | null, name: string | null, avatarUrl: string | null, cls = ""): string {
  const shown = nameOf(name);
  const all = `f-avatar${cls ? ` ${cls}` : ""}`;
  if (id !== null && avatarUrl !== null && /^https:\/\//i.test(avatarUrl)) {
    return `<span class="${all}"><img src="${esc(avatarUrl)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" /></span>`;
  }
  const initial = Array.from(shown.trim())[0]?.toUpperCase() ?? "?";
  return `<span class="${all}" style="--h: ${id === null ? 220 : hueOf(id)}" aria-hidden="true">${esc(initial)}</span>`;
}

/** A member's name as a link to their page; a former member's is plain. */
function authorHtml(id: string | null, name: string | null, cls: string): string {
  return id === null ? `<span class="${cls}">${esc(nameOf(name))}</span>` : `<a class="${cls}" href="${esc(userPath(id))}">${esc(nameOf(name))}</a>`;
}

function badgeHtml(role: "team" | "supporter" | null): string {
  if (role === "team") return `<span class="f-badge is-team">Rodeo team</span>`;
  if (role === "supporter") return `<span class="f-badge is-supporter">Supporter</span>`;
  return "";
}

function plural(n: number, one: string, many = `${one}s`): string {
  return `${n.toLocaleString("en")} ${n === 1 ? one : many}`;
}

/** The asked page number, from 1 to `pages`. */
function pageOf(c: Context, pages: number): number {
  const raw = c.req.query("page") ?? "1";
  const n = /^[0-9]{1,6}$/.test(raw) ? Number(raw) : 1;
  return Math.min(Math.max(1, n), Math.max(1, pages));
}

/** `path` with page=n in its query (left out for page 1). */
function withPage(path: string, n: number): string {
  if (n <= 1) return path;
  return `${path}${path.includes("?") ? "&" : "?"}page=${n}`;
}

function pagerHtml(path: string, page: number, pages: number): string {
  if (pages <= 1) return "";
  const prev = page > 1 ? `<a class="f-pager-prev" rel="prev" href="${esc(withPage(path, page - 1))}">Previous</a>` : `<span class="f-pager-prev" aria-disabled="true">Previous</span>`;
  const next = page < pages ? `<a class="f-pager-next" rel="next" href="${esc(withPage(path, page + 1))}">Next</a>` : `<span class="f-pager-next" aria-disabled="true">Next</span>`;
  return `<nav class="f-pager" aria-label="Pages">${prev}<span class="f-pager-at">Page ${page} of ${pages}</span>${next}</nav>`;
}

/** The row of categories, with the one being read marked. `current` null: all of them. */
function categoriesHtml(current: string | null): string {
  const link = (href: string, label: string, here: boolean): string => `<a class="f-cat" href="${esc(href)}"${here ? ' aria-current="page"' : ""}>${esc(label)}</a>`;
  return `<nav class="f-cats" aria-label="Categories">${link("/forum", "All", current === null)}${FORUM_CATEGORIES.map((cat) => link(categoryPath(cat.id), cat.name, current === cat.id)).join("")}</nav>`;
}

function flagsHtml(t: Pick<TopicRow, "pinned" | "locked" | "solved_post_id">): string {
  return (
    (t.pinned === 1 ? `<span class="f-flag is-pinned">${ICON.pin}<span>Pinned</span></span>` : "") +
    (t.solved_post_id !== null ? `<span class="f-flag is-solved">${ICON.check}<span>Solved</span></span>` : "") +
    (t.locked === 1 ? `<span class="f-flag is-locked">${ICON.lock}<span>Locked</span></span>` : "")
  );
}

/** One topic in a list. `showCategory`: its category as a chip (not in that category's own list). */
function topicRowHtml(t: TopicRow, showCategory: boolean): string {
  const cat = categoryById(t.category);
  const path = topicPath(t.id, t.slug);
  const last = topicPath(t.id, t.slug, pagesOfTopic(t));
  const state = [t.pinned === 1 ? " is-pinned" : "", t.solved_post_id !== null ? " is-solved" : "", t.locked === 1 ? " is-locked" : ""].join("");
  return (
    `<li class="f-topic${state}">` +
    avatarHtml(t.author_id, t.author_name, t.author_avatar) +
    `<div class="f-topic-main">` +
    `<a class="f-topic-title" href="${esc(path)}">${esc(t.title)}</a>` +
    `<p class="f-topic-meta">` +
    (showCategory && cat ? `<a class="f-chip" href="${esc(categoryPath(cat.id))}">${esc(cat.name)}</a>` : "") +
    authorHtml(t.author_id, t.author_name, "f-topic-author") +
    flagsHtml(t) +
    `</p></div>` +
    `<a class="f-topic-replies" href="${esc(last)}" aria-label="${esc(plural(t.replies, "reply", "replies"))}">${ICON.reply}<span>${t.replies}</span></a>` +
    `<span class="f-topic-last">${timeHtml(t.last_post_at)}</span>` +
    `</li>`
  );
}

function topicListHtml(topics: readonly TopicRow[], showCategory: boolean): string {
  return `<ol class="f-topics">${topics.map((t) => topicRowHtml(t, showCategory)).join("")}</ol>`;
}

function newTopicLink(category: string | null, label = "New topic"): string {
  const href = category ? `/forum/new?c=${encodeURIComponent(category)}` : "/forum/new";
  return `<a class="btn primary f-new" href="${esc(href)}" data-action="new">${ICON.plus}<span>${esc(label)}</span></a>`;
}

// ---- pages --------------------------------------------------------------------------------------

/** The forum's front page (every topic), or one category's. */
function listPage(c: Context, categoryId: string | null): Page {
  const cat = categoryId === null ? null : categoryById(categoryId);
  if (categoryId !== null && !cat) return missingPage();
  const base = cat ? categoryPath(cat.id) : "/forum";
  const first = listTopics({ category: cat?.id, page: 1, pinnedFirst: true });
  const pages = Math.max(1, Math.ceil(first.total / TOPICS_PER_PAGE));
  const page = pageOf(c, pages);
  const topics = page === 1 ? first.topics : listTopics({ category: cat?.id, page, pinnedFirst: true }).topics;
  const hero =
    cat === null && page === 1
      ? `<header class="f-hero"><h1 class="f-hero-title">${esc(FORUM_NAME)}</h1><p class="f-hero-line">${esc(TAGLINE)}</p></header>`
      : "";
  const heading = cat
    ? `<div class="f-bar-text"><h1 class="f-bar-title">${esc(cat.name)}</h1><p class="f-bar-line">${esc(cat.blurb)}</p></div>`
    : `<div class="f-bar-text"><h2 class="f-bar-title">Latest</h2></div>`;
  // a category only the team posts in: the button is the team's (the script shows it to them)
  const add = cat?.staffOnly ? newTopicLink(cat.id).replace("<a ", "<a hidden data-admin ") : newTopicLink(cat?.id ?? null);
  const list =
    topics.length > 0
      ? topicListHtml(topics, cat === null) + pagerHtml(base, page, pages)
      : `<div class="f-empty"><p class="f-empty-title">Nothing here yet</p>${cat?.staffOnly ? "" : `<p class="f-empty-line">Be the first to post.</p>`}</div>`;
  return {
    title: cat ? cat.name : FORUM_NAME,
    description: cat ? `${cat.blurb} The ${cat.name} category of the Rodeo forum.` : `${TAGLINE} The community forum for Rodeo, the free browser CAD app.`,
    path: withPage(base, page),
    main: `<div class="f-page" data-page="index"${cat ? ` data-category="${esc(cat.id)}"` : ""}>${hero}${categoriesHtml(cat?.id ?? null)}<div class="f-bar">${heading}${add}</div>${list}</div>`,
  };
}

/** One post of a topic's page. */
function postHtml(topic: TopicRow, post: PostRow, pagePath: string): string {
  const own = post.author_id === null ? "" : ` data-own="${esc(post.author_id)}"`;
  const isAnswer = topic.solved_post_id === post.id;
  const state = `${post.seq === 1 ? " is-op" : ""}${isAnswer ? " is-answer" : ""}`;
  const answerNote = isAnswer ? `<p class="f-answer-note">${ICON.check}<span>Answer</span></p>` : "";
  const solvedLink =
    post.seq === 1 && topic.solved_post_id !== null
      ? (() => {
          const answer = postById(topic.solved_post_id);
          return answer ? `<a class="f-solved-link" href="${esc(postPath(topic, answer))}">${ICON.check}<span>See the answer</span></a>` : "";
        })()
      : "";
  return (
    `<li class="f-post${state}" id="p-${post.id}" data-post="${post.id}" data-seq="${post.seq}"${post.author_id === null ? "" : ` data-author="${esc(post.author_id)}"`}>` +
    `<div class="f-post-side">${avatarHtml(post.author_id, post.author_name, post.author_avatar)}</div>` +
    `<div class="f-post-main">` +
    `<header class="f-post-head">` +
    authorHtml(post.author_id, post.author_name, "f-post-author") +
    badgeHtml(roleOf(post)) +
    (post.seq === 1 || post.author_id === null || post.author_id !== topic.author_id ? "" : `<span class="f-badge is-op">Author</span>`) +
    `<a class="f-post-time" href="${esc(`${pagePath}#p-${post.id}`)}">${timeHtml(post.created_at)}</a>` +
    (post.edited_at !== null ? `<span class="f-edited" title="${esc(DATE.format(new Date(post.edited_at)))}">edited</span>` : "") +
    `</header>` +
    answerNote +
    `<div class="f-body">${renderPost(post.body, pagePath)}</div>` +
    solvedLink +
    `<footer class="f-post-actions">` +
    `<button type="button" class="f-act f-like" data-action="like" aria-pressed="false" aria-label="Like">${ICON.heart}<span class="f-count">${post.likes > 0 ? post.likes : ""}</span></button>` +
    (topic.locked === 1 ? "" : `<button type="button" class="f-act" data-action="quote">Quote</button>`) +
    (post.seq === 1 ? "" : `<button type="button" class="f-act" data-action="solve" aria-pressed="${isAnswer}" hidden data-topic-own>${isAnswer ? "Not the answer" : "Mark as answer"}</button>`) +
    `<button type="button" class="f-act" data-action="edit" hidden${own}>Edit</button>` +
    `<button type="button" class="f-act is-danger" data-action="delete" hidden${own}>Delete</button>` +
    `<button type="button" class="f-act f-report" data-action="report">Report</button>` +
    `</footer>` +
    `</div></li>`
  );
}

/** What search engines read of a topic: the question, its author, and the first page's replies. */
function topicJsonLd(topic: TopicRow, posts: readonly PostRow[], url: string): unknown {
  const person = (id: string | null, name: string | null): unknown => ({ "@type": "Person", name: nameOf(name), ...(id ? { url: `${config.publicUrl}${userPath(id)}` } : {}) });
  const [first, ...replies] = posts;
  if (!first) return undefined;
  return {
    "@context": "https://schema.org",
    "@type": "DiscussionForumPosting",
    headline: topic.title,
    text: excerptOf(first.body, 5000),
    url,
    datePublished: topic.created_at,
    dateModified: first.edited_at ?? topic.created_at,
    author: person(first.author_id, first.author_name),
    isPartOf: { "@type": "WebSite", name: FORUM_NAME, url: `${config.publicUrl}/forum` },
    interactionStatistic: [
      { "@type": "InteractionCounter", interactionType: "https://schema.org/CommentAction", userInteractionCount: topic.replies },
      { "@type": "InteractionCounter", interactionType: "https://schema.org/LikeAction", userInteractionCount: first.likes },
    ],
    comment: replies.map((r) => ({
      "@type": "Comment",
      text: excerptOf(r.body, 5000),
      datePublished: r.created_at,
      url: `${url}#p-${r.id}`,
      author: person(r.author_id, r.author_name),
    })),
  };
}

function topicPage(c: Context, topic: TopicRow): Page {
  const cat = categoryById(topic.category);
  const pages = pagesOfTopic(topic);
  const page = pageOf(c, pages);
  const base = topicPath(topic.id, topic.slug);
  const path = withPage(base, page);
  const posts = postsOf(topic.id, page);
  const first = posts[0];
  const crumbs = `<nav class="f-crumbs" aria-label="You are in"><a href="/forum">Forum</a>${cat ? `<span aria-hidden="true">/</span><a href="${esc(categoryPath(cat.id))}">${esc(cat.name)}</a>` : ""}</nav>`;
  const flags = flagsHtml(topic);
  const head =
    `<header class="f-topic-head">` +
    `<h1 class="f-title">${esc(topic.title)}</h1>` +
    (flags ? `<p class="f-topic-flags">${flags}</p>` : "") +
    `<div class="f-topic-tools">` +
    `<button type="button" class="btn quiet" data-action="watch" aria-pressed="false" hidden data-signed>Watch</button>` +
    `<button type="button" class="btn quiet" data-action="pin" aria-pressed="${topic.pinned === 1}" hidden data-admin>${topic.pinned === 1 ? "Unpin" : "Pin"}</button>` +
    `<button type="button" class="btn quiet" data-action="lock" aria-pressed="${topic.locked === 1}" hidden data-admin>${topic.locked === 1 ? "Unlock" : "Lock"}</button>` +
    `</div></header>`;
  const reply =
    topic.locked === 1
      ? `<section class="f-reply" id="reply"><p class="f-locked-note">${ICON.lock}<span>This topic is locked.</span></p><div data-composer="reply" hidden data-admin></div></section>`
      : `<section class="f-reply" id="reply" aria-label="Reply"><div data-composer="reply"><button type="button" class="btn primary" data-action="signin">Sign in to reply</button></div></section>`;
  const attrs =
    ` data-page="topic" data-topic="${topic.id}" data-slug="${esc(topic.slug)}" data-category="${esc(topic.category)}" data-locked="${topic.locked}" data-pinned="${topic.pinned}"` +
    (topic.author_id === null ? "" : ` data-author="${esc(topic.author_id)}"`) +
    (topic.solved_post_id === null ? "" : ` data-solved="${topic.solved_post_id}"`);
  return {
    title: page > 1 ? `${topic.title} (page ${page})` : topic.title,
    description: describe(first && page === 1 ? excerptOf(first.body, 300) || topic.title : `${topic.title}: page ${page} of the discussion on the Rodeo forum.`),
    path,
    jsonLd: page === 1 ? topicJsonLd(topic, posts, `${config.publicUrl}${base}`) : undefined,
    main:
      `<div class="f-page"${attrs}>${crumbs}${head}` +
      `<ol class="f-posts">${posts.map((p) => postHtml(topic, p, path)).join("")}</ol>` +
      pagerHtml(base, page, pages) +
      // the reply box belongs after the last post: on an earlier page, a way to it
      (page < pages ? `<p class="f-more"><a class="btn quiet" href="${esc(`${withPage(base, pages)}#reply`)}">Go to the latest replies</a></p>` : reply) +
      `</div>`,
  };
}

function searchPage(c: Context): Page {
  const q = cleanLine(c.req.query("q"), 80);
  const form =
    `<form class="f-search-form" action="/forum/search" method="get" role="search">` +
    `<input class="f-input" type="search" name="q" value="${esc(q)}" placeholder="Search the forum" aria-label="Search the forum" autocomplete="off" />` +
    `<button class="btn primary" type="submit">${ICON.search}<span>Search</span></button></form>`;
  let results = "";
  let path = "/forum/search";
  if (q.length >= 2) {
    if (!allowed(`forum:search:${clientIp(c)}`, 40, 5 * MINUTE)) {
      return { title: "Search", description: "", path, noindex: true, status: 429, main: `<div class="f-page" data-page="search"><h1 class="f-title">Search</h1>${form}<div class="f-empty"><p class="f-empty-title">Too many searches</p><p class="f-empty-line">Try again in a few minutes.</p></div></div>` };
    }
    const first = listTopics({ search: q, page: 1 });
    const pages = Math.max(1, Math.ceil(first.total / TOPICS_PER_PAGE));
    const page = pageOf(c, pages);
    const topics = page === 1 ? first.topics : listTopics({ search: q, page }).topics;
    path = `/forum/search?q=${encodeURIComponent(q)}`;
    results =
      topics.length > 0
        ? `<p class="f-found">${esc(plural(first.total, "topic"))}</p>${topicListHtml(topics, true)}${pagerHtml(path, page, pages)}`
        : `<div class="f-empty"><p class="f-empty-title">Nothing found</p><p class="f-empty-line">Try other words, or ask it as a new topic.</p>${newTopicLink(null)}</div>`;
  }
  return {
    title: q ? `Search: ${q}` : "Search",
    description: "Search the Rodeo forum.",
    path,
    noindex: true,
    main: `<div class="f-page" data-page="search"><h1 class="f-title">Search</h1>${form}${results}</div>`,
  };
}

function memberPage(c: Context, id: string): Page {
  const member = /^[A-Za-z0-9_-]{1,64}$/.test(id) ? memberById(id) : undefined;
  if (!member) return missingPage();
  const path = userPath(member.id);
  const first = listTopics({ authorId: member.id, page: 1 });
  const pages = Math.max(1, Math.ceil(first.total / TOPICS_PER_PAGE));
  const page = pageOf(c, pages);
  const topics = page === 1 ? first.topics : listTopics({ authorId: member.id, page }).topics;
  const replies = page === 1 ? repliesBy(member.id, 20) : [];
  const role = roleOf({ author_email: member.email, author_supporter_until: member.supporter_until });
  const replyCount = member.posts - member.topics;
  const header =
    `<header class="f-member">${avatarHtml(member.id, member.name, member.avatar_url, "is-large")}` +
    `<div class="f-member-text"><h1 class="f-title">${esc(member.name)}</h1>` +
    `<p class="f-member-meta">${badgeHtml(role)}<span>Joined ${timeHtml(member.created_at).replace(" data-rel", "")}</span><span>${esc(plural(member.topics, "topic"))}</span><span>${esc(plural(replyCount, "reply", "replies"))}</span></p></div>` +
    `<div class="f-member-tools"><button type="button" class="btn quiet" data-action="rename" hidden data-own="${esc(member.id)}">Change name</button>` +
    // a spam account's posts, gone in one step: the team's
    (member.posts > 0 ? `<button type="button" class="btn quiet is-danger" data-action="purge" hidden data-admin>Remove all posts</button>` : "") +
    `</div></header>`;
  const replyList =
    replies.length > 0
      ? `<h2 class="f-section">Replies</h2><ol class="f-replies">${replies
          .map(
            (r) =>
              `<li class="f-reply-item"><a class="f-reply-topic" href="${esc(postPath({ id: r.topic_id, slug: r.topic_slug }, r))}">${esc(r.topic_title)}</a>` +
              `<p class="f-reply-excerpt">${esc(excerptOf(r.body, 180))}</p>${timeHtml(r.created_at)}</li>`,
          )
          .join("")}</ol>`
      : "";
  return {
    title: member.name,
    description: `${member.name}'s topics and replies on the Rodeo forum.`,
    path: withPage(path, page),
    noindex: true,
    main:
      `<div class="f-page" data-page="user" data-user="${esc(member.id)}">${header}` +
      (topics.length > 0 ? `<h2 class="f-section">Topics</h2>${topicListHtml(topics, true)}${pagerHtml(path, page, pages)}` : "") +
      replyList +
      (member.posts === 0 ? `<div class="f-empty"><p class="f-empty-title">Nothing posted yet</p></div>` : "") +
      `</div>`,
  };
}

/** A page the script fills: the form for a new topic, or the team's reports or files. */
function shellPage(kind: "new" | "reports" | "files", c: Context): Page {
  if (kind === "new") {
    const cat = categoryById(c.req.query("c") ?? "");
    return {
      title: "New topic",
      description: "Start a topic on the Rodeo forum.",
      path: "/forum/new",
      noindex: true,
      main:
        `<div class="f-page" data-page="new"${cat ? ` data-category="${esc(cat.id)}"` : ""}><nav class="f-crumbs" aria-label="You are in"><a href="/forum">Forum</a></nav>` +
        `<h1 class="f-title">New topic</h1><div data-composer="topic"><button type="button" class="btn primary" data-action="signin">Sign in to post</button></div></div>`,
    };
  }
  if (kind === "files") {
    return {
      title: "Files",
      description: "",
      path: "/forum/files",
      noindex: true,
      main: `<div class="f-page" data-page="files"><nav class="f-crumbs" aria-label="You are in"><a href="/forum">Forum</a></nav><h1 class="f-title">Files</h1><div class="f-reports" data-files></div></div>`,
    };
  }
  return {
    title: "Reports",
    description: "",
    path: "/forum/reports",
    noindex: true,
    main: `<div class="f-page" data-page="reports"><nav class="f-crumbs" aria-label="You are in"><a href="/forum">Forum</a></nav><h1 class="f-title">Reports</h1><div class="f-reports" data-reports></div></div>`,
  };
}

function messagePage(title: string, line: string, path: string, status: 200 | 403 | 404 | 429 = 200): Page {
  return {
    title,
    description: "",
    path,
    noindex: true,
    status,
    main: `<div class="f-page" data-page="message"><div class="f-empty"><p class="f-empty-title">${esc(title)}</p><p class="f-empty-line">${esc(line)}</p><a class="btn primary" href="/forum">Back to the forum</a></div></div>`,
  };
}

function missingPage(): Page {
  return messagePage("That page isn't here", "It may have been removed, or the link is wrong.", "/forum", 404);
}

// ---- the template -------------------------------------------------------------------------------

function headBlock(page: Page): string {
  const url = `${config.publicUrl}${page.path}`;
  const title = page.title === FORUM_NAME ? `${FORUM_NAME}: questions, ideas and work made in Rodeo` : `${page.title} | ${FORUM_NAME}`;
  const lines = [`<title>${esc(title)}</title>`];
  if (page.description) lines.push(`<meta name="description" content="${esc(page.description)}" />`);
  if (page.noindex) lines.push(`<meta name="robots" content="noindex" />`);
  else lines.push(`<link rel="canonical" href="${esc(url)}" />`);
  lines.push(
    `<meta property="og:type" content="${page.jsonLd ? "article" : "website"}" />`,
    `<meta property="og:site_name" content="${esc(FORUM_NAME)}" />`,
    `<meta property="og:title" content="${esc(page.title)}" />`,
    ...(page.description ? [`<meta property="og:description" content="${esc(page.description)}" />`] : []),
    `<meta property="og:url" content="${esc(url)}" />`,
    `<meta property="og:image" content="${esc(`${config.publicUrl}/og/rodeo.png`)}" />`,
    `<meta name="twitter:card" content="summary" />`,
  );
  if (page.jsonLd !== undefined) lines.push(`<script type="application/ld+json">${scriptJson(page.jsonLd)}</script>`);
  return lines.join("\n    ");
}

async function send(c: Context, page: Page): Promise<Response> {
  const html = await loadTemplate("forum.html");
  if (html === null) {
    c.header("Cache-Control", "no-store");
    return c.text("The forum's page is not built on this server (web/dist/forum.html is missing).", 404);
  }
  let frame = html;
  let policy = "frame-ancestors 'self'";
  if (devUrl === null) {
    // Members' words are on these pages: only the build's own scripts run, whatever a post manages to
    // hold. The template's inline scripts are marked before the page is put in, so nothing in a page
    // can be marked with them.
    const nonce = randomBytes(16).toString("base64");
    frame = frame.replace(/<script(?=[\s>])(?![^>]*\bsrc=)/g, `<script nonce="${nonce}"`);
    policy = `default-src 'self'; script-src 'self' 'nonce-${nonce}'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'`;
  }
  const out = fillBlock(fillBlock(frame, "forum:head", headBlock(page)), "forum:main", page.main);
  c.header("Content-Type", "text/html; charset=utf-8");
  // the same for everyone, but a new reply must show at once: always asked for again
  c.header("Cache-Control", "no-cache");
  c.header("X-Frame-Options", "SAMEORIGIN");
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "strict-origin-when-cross-origin");
  // the service worker keeps the editor's shell from a navigation's answer; a forum page is not the shell
  c.header("X-Openvwx-Page", "forum");
  c.header("Content-Security-Policy", policy);
  c.status(page.status ?? 200);
  return c.body(out);
}

/** The sitemap: the forum, its categories and every topic. */
export function forumSitemapXml(publicUrl: string): string {
  const url = (path: string, lastmod?: string): string => `  <url><loc>${esc(`${publicUrl}${path}`)}</loc>${lastmod ? `<lastmod>${esc(lastmod)}</lastmod>` : ""}</url>`;
  const urls = [url("/forum"), ...FORUM_CATEGORIES.map((cat) => url(categoryPath(cat.id))), ...topicsForSitemap().map((t) => url(topicPath(t.id, t.slug), t.last_post_at))];
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>\n`;
}

/** Adds the forum's pages. They go after forum.ts's routes (a post's picture is under /forum too) and before the editor's catch-all. */
export function registerForumPages(app: Hono): void {
  app.get("/sitemap-forum.xml", (c) => {
    c.header("Content-Type", "application/xml; charset=utf-8");
    c.header("Cache-Control", "public, max-age=3600");
    return c.body(forumSitemapXml(config.publicUrl));
  });
  app.get("/forum.html", (c) => c.redirect("/forum", 301));
  app.get("/forum/", (c) => c.redirect("/forum", 301));
  app.get("/forum", (c) => send(c, listPage(c, null)));
  app.get("/forum/c/:category", (c) => send(c, listPage(c, c.req.param("category"))));
  app.get("/forum/new", (c) => send(c, shellPage("new", c)));
  app.get("/forum/reports", (c) => send(c, shellPage("reports", c)));
  app.get("/forum/files", (c) => send(c, shellPage("files", c)));

  // a post's file: a download for whoever may have it (forum.ts fileFor), a page saying why not for the rest
  app.get("/forum/file/:id/:name", async (c) => {
    const path = `/forum/file/${c.req.param("id")}`;
    const answer = fileFor(c, c.req.param("id"));
    if ("file" in answer) return (await fileResponse(c, answer.file)) ?? send(c, missingPage());
    if (answer.refused === 403) return send(c, messagePage("Sent to the Rodeo team only", "Only the team and whoever sent this file can open it. If it is yours, sign in first.", path, 403));
    if (answer.refused === 429) return send(c, messagePage("Too many downloads", "Try again in a few minutes.", path, 429));
    return send(c, missingPage());
  });
  app.get("/forum/search", (c) => send(c, searchPage(c)));
  app.get("/forum/u/:id", (c) => send(c, memberPage(c, c.req.param("id"))));

  // one address a topic: any other slug (an old title's, or none) goes to the one it has now
  const topic = (c: Context): Response | Promise<Response> => {
    const raw = c.req.param("id") ?? "";
    const found = /^[1-9][0-9]{0,14}$/.test(raw) ? topicById(Number(raw)) : undefined;
    if (!found) return send(c, missingPage());
    if (c.req.param("slug") !== found.slug) {
      const query = new URL(c.req.url).search;
      return c.redirect(`${topicPath(found.id, found.slug)}${query}`, 301);
    }
    return send(c, topicPage(c, found));
  };
  app.get("/forum/t/:id", topic);
  app.get("/forum/t/:id/:slug", topic);

  // the link at the foot of a reply's email: it stops those emails, and says so
  app.get("/forum/unwatch", (c) => {
    const topicId = unwatchByToken(c.req.query("t") ?? "");
    const found = topicId === null ? undefined : topicById(topicId);
    return send(
      c,
      topicId === null
        ? messagePage("That link has been used", "You are not getting emails for that topic.", "/forum/unwatch")
        : messagePage("Emails off", found ? `You won't get emails about “${found.title}” any more.` : "You won't get emails about that topic any more.", "/forum/unwatch"),
    );
  });

  app.get("/forum/*", (c) => send(c, missingPage()));
}
