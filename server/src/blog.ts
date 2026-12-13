// The blog on the site (rodeo.build/blog): one article per file in docs/blog, written in markdown with a front
// matter block (title, date, description, and draft: true for an article not yet published). The index lists
// the articles newest first, each article is a page of its own, the feed is an Atom file, and the sitemap
// lists the articles with their dates. Drafts are served only when the server is not in production, so a
// draft can be read in development and never reaches the public site. Each page is filled into the template
// web/blog.html; the figures an article uses are SVG files in docs/blog/figures, served beside the articles.

import { readdir, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { Context, Hono } from "hono";
import { config } from "./config.ts";
import { env } from "./env.ts";
import { describe, fillBlock, scriptJson } from "./guide.ts";
import { escapeHtml, type Heading, renderMarkdown } from "./markdown.ts";
import { loadTemplate } from "./template.ts";

const BLOG_NAME = "Rodeo blog";
const INDEX_TITLE = "Rodeo blog: how CAD files are read and written";
const INDEX_DESCRIPTION = "Articles from the people who build Rodeo, on how CAD and BIM files are laid out and how their readers are checked.";
const EDIT_BASE = "https://github.com/rodeobuild/rodeo/blob/main/docs/blog/";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** a figure an article shows: an SVG file in docs/blog/figures, named in lower case */
const FIGURE = /^figures\/[a-z0-9][a-z0-9-]*\.svg$/;

/** One article: its front matter and its rendered body. `path` is its address on the site. */
export interface Post {
  readonly slug: string;
  readonly file: string;
  readonly path: string;
  readonly title: string;
  /** the date as written, YYYY-MM-DD */
  readonly date: string;
  /** the meta description, cut to a length a search engine shows */
  readonly description: string;
  /** the description as the front matter gives it, unchanged */
  readonly summary: string;
  readonly draft: boolean;
  readonly html: string;
  readonly headings: readonly Heading[];
}

/** The blog: every article by slug, and the articles newest first (drafts included; see visiblePosts). */
export interface Blog {
  readonly posts: ReadonlyMap<string, Post>;
  readonly newestFirst: readonly Post[];
}

/** The front matter block at the top of a file: `---`, `key: value` lines, `---`. Returns the values and the body after it. */
export function parseFront(source: string): { front: Record<string, string>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(source);
  if (!m) throw new Error("the article has no front matter (a --- block with title, date and description)");
  const front: Record<string, string> = {};
  for (const line of m[1].split(/\r?\n/)) {
    if (line.trim() === "") continue;
    const colon = line.indexOf(":");
    if (colon < 0) throw new Error(`front matter line without a colon: ${line}`);
    const key = line.slice(0, colon).trim().toLowerCase();
    let value = line.slice(colon + 1).trim();
    if (/^(["']).*\1$/.test(value)) value = value.slice(1, -1);
    front[key] = value;
  }
  return { front, body: source.slice(m[0].length) };
}

/** A date written YYYY-MM-DD that is a real day; the page and the feed both use it. */
function checkDate(value: string | undefined, file: string): string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error(`${file}: date must be YYYY-MM-DD`);
  const d = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== value) throw new Error(`${file}: ${value} is not a real date`);
  return value;
}

/**
 * One article from its file's text. Comments in the markdown (<!-- ... -->, which the articles use for
 * the source of each paragraph) are taken out before rendering, so they never reach the page. A figure is
 * written ![text](figures/name.svg) and is served from docs/blog.
 */
export function readPost(file: string, source: string): Post {
  const { front, body } = parseFront(source);
  const title = front.title;
  if (!title) throw new Error(`${file}: the front matter has no title`);
  const description = front.description;
  if (!description) throw new Error(`${file}: the front matter has no description`);
  const date = checkDate(front.date, file);
  const slug = file.replace(/\.md$/i, "").toLowerCase();
  if (!/^[a-z0-9][a-z0-9-]*$/.test(slug)) throw new Error(`${file}: the file name must be lower-case words joined by dashes`);
  const path = `/blog/${slug}`;
  const r = renderMarkdown(body.replace(/<!--[\s\S]*?-->/g, ""), {
    pagePath: path,
    imageSrc: (src) => (FIGURE.test(src) ? `/blog/${src}` : ""),
  });
  return {
    slug,
    file,
    path,
    title,
    date,
    description: describe(description),
    summary: description,
    draft: /^(true|yes)$/i.test(front.draft ?? ""),
    html: r.html,
    headings: r.headings,
  };
}

/** The blog from its files (name to source). Newest first; ties keep the file names' order. */
export function buildBlog(sources: ReadonlyMap<string, string>): Blog {
  const posts = new Map<string, Post>();
  for (const [file, source] of sources) {
    if (!/\.md$/i.test(file)) continue;
    const post = readPost(file, source);
    if (posts.has(post.slug)) throw new Error(`two articles have the slug ${post.slug}`);
    posts.set(post.slug, post);
  }
  const newestFirst = [...posts.values()].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.slug < b.slug ? -1 : 1));
  return { posts, newestFirst };
}

/** The articles a visitor may see: every one outside production, and the published ones in production. */
export function visiblePosts(blog: Blog, drafts: boolean): Post[] {
  return blog.newestFirst.filter((p) => drafts || !p.draft);
}

/** The date as a reader sees it: 13 December 2026. */
export function formatDate(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return `${d} ${MONTHS[m - 1]} ${y}`;
}

/** The folder of the articles: BLOG_DIR, or docs/blog in the repository (the Docker image copies it there). */
export function blogDir(): string {
  return resolve(env("BLOG_DIR") ?? join(import.meta.dirname, "../../docs/blog"));
}

/** The blog, read on first use and kept; an article that does not read is logged and left out. Null when the folder is missing. */
let loaded: Blog | null = null;

export async function loadBlog(): Promise<Blog | null> {
  if (loaded) return loaded;
  const dir = blogDir();
  let names: string[];
  try {
    names = await readdir(dir);
  } catch (err) {
    console.error(`[blog] could not read the blog in ${dir}:`, err instanceof Error ? err.message : err);
    return null;
  }
  const sources = new Map<string, string>();
  for (const name of names) {
    if (!/\.md$/i.test(name)) continue;
    const source = await readFile(join(dir, name), "utf8");
    try {
      readPost(name, source);
      sources.set(name, source);
    } catch (err) {
      console.error(`[blog] left out ${name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  loaded = buildBlog(sources);
  return loaded;
}

/** The meta tags and the structured data of a page: the title, the description, the address, Open Graph and the card. */
function headBlock(title: string, description: string, url: string, publicUrl: string, post: Post | null, draft: boolean): string {
  const image = `${publicUrl}/og/rodeo.png`;
  const graph = post
    ? {
        "@context": "https://schema.org",
        "@type": "BlogPosting",
        headline: post.title,
        description: post.description,
        datePublished: post.date,
        dateModified: post.date,
        url,
        inLanguage: "en",
        mainEntityOfPage: url,
        isPartOf: { "@type": "Blog", name: BLOG_NAME, url: `${publicUrl}/blog` },
        publisher: { "@type": "Organization", name: "Rodeo", url: publicUrl },
      }
    : {
        "@context": "https://schema.org",
        "@type": "Blog",
        name: BLOG_NAME,
        description: INDEX_DESCRIPTION,
        url,
        inLanguage: "en",
        publisher: { "@type": "Organization", name: "Rodeo", url: publicUrl },
      };
  return [
    `<title>${escapeHtml(title)}</title>`,
    `<meta name="description" content="${escapeHtml(description)}" />`,
    ...(draft ? [`<meta name="robots" content="noindex" />`] : []),
    `<link rel="canonical" href="${escapeHtml(url)}" />`,
    `<link rel="alternate" type="application/atom+xml" title="${escapeHtml(BLOG_NAME)}" href="${escapeHtml(`${publicUrl}/blog/feed.xml`)}" />`,
    `<meta property="og:type" content="${post ? "article" : "website"}" />`,
    `<meta property="og:site_name" content="Rodeo" />`,
    `<meta property="og:title" content="${escapeHtml(title)}" />`,
    `<meta property="og:description" content="${escapeHtml(description)}" />`,
    `<meta property="og:url" content="${escapeHtml(url)}" />`,
    `<meta property="og:image" content="${escapeHtml(image)}" />`,
    `<meta name="twitter:card" content="summary_large_image" />`,
    `<script type="application/ld+json">${scriptJson(graph)}</script>`,
  ].join("\n    ");
}

/** The article's page: the template with its head, its heading with the date, its body and the edit link. */
export function renderArticlePage(template: string, post: Post, publicUrl: string): string {
  const url = `${publicUrl}${post.path}`;
  let html = fillBlock(template, "blog:head", headBlock(`${post.title} | ${BLOG_NAME}`, post.description, url, publicUrl, post, post.draft));
  const draft = post.draft ? ` <span class="b-draft">Draft</span>` : "";
  const head =
    `<header class="b-head"><p class="b-date"><time datetime="${post.date}">${formatDate(post.date)}</time>${draft}</p>` +
    `<h1>${escapeHtml(post.title)}</h1></header>`;
  html = fillBlock(html, "blog:body", `<article class="b-article">${head}${post.html}</article>`);
  html = fillBlock(html, "blog:foot", footBlock(post.file));
  return html;
}

/** The index: every article the visitor may see, newest first, with its date and description. */
export function renderIndexPage(template: string, posts: readonly Post[], publicUrl: string): string {
  const url = `${publicUrl}/blog`;
  let html = fillBlock(template, "blog:head", headBlock(INDEX_TITLE, INDEX_DESCRIPTION, url, publicUrl, null, false));
  const items = posts
    .map(
      (p) =>
        `<li class="b-item"><p class="b-date"><time datetime="${p.date}">${formatDate(p.date)}</time>${p.draft ? ` <span class="b-draft">Draft</span>` : ""}</p>` +
        `<h2><a href="${escapeHtml(p.path)}">${escapeHtml(p.title)}</a></h2><p>${escapeHtml(p.description)}</p></li>`,
    )
    .join("");
  const list = posts.length > 0 ? `<ol class="b-list">${items}</ol>` : `<p>No articles yet.</p>`;
  html = fillBlock(html, "blog:body", `<section class="b-index"><h1>Blog</h1>${list}</section>`);
  html = fillBlock(html, "blog:foot", "");
  return html;
}

/** The page for an address the blog has no article at: the same frame, a note, and a link back. */
export function renderMissingPage(template: string): string {
  const head = [`<title>Page not found | ${BLOG_NAME}</title>`, `<meta name="description" content="The blog has no article at this address." />`, `<meta name="robots" content="noindex" />`].join("\n    ");
  let html = fillBlock(template, "blog:head", head);
  html = fillBlock(html, "blog:body", `<section class="b-index"><h1>This article is not on the blog</h1><p>Start from the <a href="/blog">blog</a>.</p></section>`);
  html = fillBlock(html, "blog:foot", "");
  return html;
}

/** The foot of an article: the link to edit its file on GitHub. */
function footBlock(file: string): string {
  return `<p class="b-foot">Found a mistake or something missing? <a href="${escapeHtml(EDIT_BASE + file)}">Edit this article on GitHub</a>.</p>`;
}

/** The Atom feed: the visible articles, newest first. */
export function blogFeedXml(posts: readonly Post[], publicUrl: string): string {
  const updated = posts.length > 0 ? `${posts[0].date}T00:00:00Z` : new Date(0).toISOString();
  const entries = posts.map(
    (p) =>
      `  <entry>\n    <title>${escapeHtml(p.title)}</title>\n    <link rel="alternate" href="${escapeHtml(`${publicUrl}${p.path}`)}" />\n    <id>${escapeHtml(`${publicUrl}${p.path}`)}</id>\n    <published>${p.date}T00:00:00Z</published>\n    <updated>${p.date}T00:00:00Z</updated>\n    <summary>${escapeHtml(p.description)}</summary>\n  </entry>`,
  );
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<feed xmlns="http://www.w3.org/2005/Atom">`,
    `  <title>${escapeHtml(BLOG_NAME)}</title>`,
    `  <subtitle>${escapeHtml(INDEX_DESCRIPTION)}</subtitle>`,
    `  <link rel="self" href="${escapeHtml(`${publicUrl}/blog/feed.xml`)}" />`,
    `  <link rel="alternate" href="${escapeHtml(`${publicUrl}/blog`)}" />`,
    `  <id>${escapeHtml(`${publicUrl}/blog`)}</id>`,
    `  <updated>${updated}</updated>`,
    `  <author><name>Rodeo</name></author>`,
    ...entries,
    `</feed>`,
    ``,
  ].join("\n");
}

/** The sitemap of the blog: the index and each visible article, with its date as lastmod. */
export function blogSitemapXml(posts: readonly Post[], publicUrl: string): string {
  const urls = [`  <url><loc>${escapeHtml(`${publicUrl}/blog`)}</loc></url>`, ...posts.map((p) => `  <url><loc>${escapeHtml(`${publicUrl}${p.path}`)}</loc><lastmod>${p.date}</lastmod></url>`)];
  return [`<?xml version="1.0" encoding="UTF-8"?>`, `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">`, ...urls, `</urlset>`, ""].join("\n");
}

/** Figures: an SVG file of docs/blog/figures, read from disk when asked for. */
const figureDir = (): string => join(blogDir(), "figures");

/** Sends a page as HTML that browsers may not frame from other sites, with the service worker's marker. */
async function servePage(c: Context, html: string | null, cache: string, status: 200 | 404 = 200): Promise<Response> {
  if (html === null) {
    c.header("Cache-Control", "no-store");
    return c.text("The blog page is not built on this server (web/dist/blog.html is missing).", 404);
  }
  c.header("Content-Type", "text/html; charset=utf-8");
  c.header("Cache-Control", cache);
  c.header("Content-Security-Policy", "frame-ancestors 'self'");
  c.header("X-Frame-Options", "SAMEORIGIN");
  c.header("X-Content-Type-Options", "nosniff");
  c.header("Referrer-Policy", "strict-origin-when-cross-origin");
  // the service worker keeps the editor's shell from a navigation's answer; a blog page is not the shell
  c.header("X-Openvwx-Page", "blog");
  c.status(status);
  return c.body(html);
}

/** The drafts are shown outside production only; in production they do not exist for a visitor. */
const showDrafts = (): boolean => !config.production;

/** Adds the blog's routes. They go before the editor's catch-all (registerStatic), so they answer first. */
export function registerBlog(app: Hono): void {
  app.get("/sitemap-blog.xml", async (c) => {
    const blog = await loadBlog();
    if (!blog) return c.text("The blog is not in this build (docs/blog is missing).", 404);
    c.header("Content-Type", "application/xml; charset=utf-8");
    c.header("Cache-Control", "public, max-age=3600");
    return c.body(blogSitemapXml(visiblePosts(blog, showDrafts()), config.publicUrl));
  });
  app.get("/blog.html", (c) => c.redirect("/blog", 301));
  app.get("/blog/", (c) => c.redirect("/blog", 301));
  app.get("/blog/feed.xml", async (c) => {
    const blog = await loadBlog();
    if (!blog) return c.text("The blog is not in this build (docs/blog is missing).", 404);
    c.header("Content-Type", "application/atom+xml; charset=utf-8");
    c.header("Cache-Control", "public, max-age=3600");
    return c.body(blogFeedXml(visiblePosts(blog, showDrafts()), config.publicUrl));
  });
  app.get("/blog/figures/:file", async (c) => {
    const file = c.req.param("file");
    if (!FIGURE.test(`figures/${file}`)) return c.text("Not found", 404);
    try {
      const svg = await readFile(join(figureDir(), file), "utf8");
      c.header("Content-Type", "image/svg+xml; charset=utf-8");
      c.header("Cache-Control", "public, max-age=3600");
      c.header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'");
      c.header("X-Content-Type-Options", "nosniff");
      return c.body(svg);
    } catch {
      return c.text("Not found", 404);
    }
  });
  app.get("/blog", async (c) => {
    const blog = await loadBlog();
    const template = await loadTemplate("blog.html");
    if (!blog) return c.text("The blog is not in this build (docs/blog is missing).", 404);
    return servePage(c, template === null ? null : renderIndexPage(template, visiblePosts(blog, showDrafts()), config.publicUrl), "public, max-age=300");
  });
  app.get("/blog/:slug", async (c) => {
    const blog = await loadBlog();
    const template = await loadTemplate("blog.html");
    if (!blog) return c.text("The blog is not in this build (docs/blog is missing).", 404);
    const slug = c.req.param("slug").toLowerCase();
    const post = blog.posts.get(slug) ?? null;
    if (!post || (post.draft && !showDrafts())) {
      return servePage(c, template === null ? null : renderMissingPage(template), "no-store", 404);
    }
    // one address per article: an upper-case name goes to the lower-case one
    if (c.req.param("slug") !== slug) return c.redirect(post.path, 301);
    return servePage(c, template === null ? null : renderArticlePage(template, post, config.publicUrl), post.draft ? "no-store" : "public, max-age=300");
  });
}
