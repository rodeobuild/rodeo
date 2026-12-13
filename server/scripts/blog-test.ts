// Tests for the blog (src/blog.ts over docs/blog, or a folder of fixtures): node scripts/blog-test.ts
// The unit part reads the front matter, the drafts' visibility, the order, the pages, the feed (checked as
// well-formed XML with the right dates), the sitemap, the escapes and the figures. With --server, real servers
// on loopback ports check the routes, the headers, the 404 and the drafts: one in development (a draft is
// shown) and one in production (a draft does not exist for a visitor).

import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fillSiteChrome } from "../../web/src/site/chrome.ts";
import {
  blogFeedXml,
  blogSitemapXml,
  buildBlog,
  formatDate,
  parseFront,
  readPost,
  renderArticlePage,
  renderIndexPage,
  renderMissingPage,
  visiblePosts,
  type Blog,
  type Post,
} from "../src/blog.ts";

const TEMPLATE_PATH = join(import.meta.dirname, "../../web/blog.html");
const template = fillSiteChrome(readFileSync(TEMPLATE_PATH, "utf8"));
const BASE_URL = "http://x.test";

// three articles: two published (the newer one has a comment, a figure, a table and code) and a draft
const FIXTURES = new Map<string, string>([
  [
    "first-post.md",
    `---
title: The first post
date: 2026-11-02
description: The first article's summary, which a search engine shows.
---

The first article starts with a paragraph of its own.
<!-- src: a fixture for the test -->

## A section

Text with a \`code span\` and a [link](https://example.com/page).
`,
  ],
  [
    "second-post.md",
    `---
title: "Fish & chips: a second post"
date: 2026-12-01
description: "A second article, with quotes and an ampersand."
---

A paragraph with <!-- src: a comment that must not show --> a comment inside it.

![The figure text](figures/byte-layout.svg)

| Offset | Bytes | Meaning |
| --- | --- | --- |
| 0 | 4 | a tag |

\`\`\`
0000  56 57 58 00
\`\`\`
`,
  ],
  [
    "hidden-draft.md",
    `---
title: A draft
date: 2026-12-10
description: Not yet published.
draft: true
---

Draft text.
`,
  ],
]);

let failures = 0;

/** Runs one check, printing ok or FAIL with the reason. */
async function check(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (err) {
    failures++;
    console.log(`FAIL ${name}`);
    console.log(`     ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * A small well-formedness check for the feed and the sitemap: every opened element is closed in the right
 * order, the declaration and root are there, and no bare & or < appears in text. Enough for what the server writes.
 */
function assertWellFormedXml(xml: string): void {
  assert.ok(xml.startsWith("<?xml version="), "an XML declaration first");
  const stack: string[] = [];
  const tag = /<(\/?)([A-Za-z][\w:-]*)([^>]*?)(\/?)>|<\?[\s\S]*?\?>|([^<]+)/g;
  for (const m of xml.matchAll(tag)) {
    if (m[5] !== undefined) {
      assert.ok(!/&(?!(amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/.test(m[5]), `a bare & in text: ${m[5].slice(0, 60)}`);
      assert.ok(!m[5].includes("<") && !m[5].includes(">"), "a bare < or > in text");
      continue;
    }
    if (m[2] === undefined) continue; // the declaration
    if (m[1] === "/") {
      assert.equal(stack.pop(), m[2], `the close of </${m[2]}> matches its open tag`);
    } else if (m[4] !== "/") {
      stack.push(m[2]);
    }
  }
  assert.deepEqual(stack, [], "every element is closed");
}

/** The text of every <tag> in an XML document, in order. */
function tagTexts(xml: string, name: string): string[] {
  return [...xml.matchAll(new RegExp(`<${name}>([^<]*)</${name}>`, "g"))].map((m) => m[1]);
}

/** The blog as the unit part builds it from the fixtures. */
function fixtureBlog(): Blog {
  return buildBlog(FIXTURES);
}

/** The article called `slug` from the fixtures. */
function post(blog: Blog, slug: string): Post {
  const p = blog.posts.get(slug);
  assert.ok(p, `the article ${slug}`);
  return p;
}

async function unitPart(): Promise<void> {
  const blog = fixtureBlog();

  await check("the front matter gives the values; a missing block throws", () => {
    const { front, body } = parseFront(FIXTURES.get("second-post.md")!);
    assert.equal(front.title, "Fish & chips: a second post", "quotes around a value are taken off");
    assert.equal(front.date, "2026-12-01");
    assert.ok(body.trimStart().startsWith("A paragraph"), "the body starts after the block");
    assert.throws(() => parseFront("# no front matter\n"), /no front matter/);
  });

  await check("a bad date, a missing title and a missing description are refused", () => {
    const base = (extra: string) => `---\n${extra}\n---\n\nText.\n`;
    assert.throws(() => readPost("x.md", base("title: T\ndate: 2026-02-30\ndescription: D")), /not a real date/);
    assert.throws(() => readPost("x.md", base("title: T\ndate: 2026/01/02\ndescription: D")), /YYYY-MM-DD/);
    assert.throws(() => readPost("x.md", base("date: 2026-01-02\ndescription: D")), /no title/);
    assert.throws(() => readPost("x.md", base("title: T\ndate: 2026-01-02")), /no description/);
    assert.throws(() => readPost("Not Lower.md", base("title: T\ndate: 2026-01-02\ndescription: D")), /lower-case/);
  });

  await check("the articles are newest first, the file's name is the slug", () => {
    assert.deepEqual(
      blog.newestFirst.map((p) => p.slug),
      ["hidden-draft", "second-post", "first-post"],
    );
    assert.equal(post(blog, "second-post").path, "/blog/second-post");
  });

  await check("a draft is visible outside production only; the index and feed follow", () => {
    assert.deepEqual(visiblePosts(blog, false).map((p) => p.slug), ["second-post", "first-post"]);
    assert.deepEqual(visiblePosts(blog, true).map((p) => p.slug), ["hidden-draft", "second-post", "first-post"]);
  });

  await check("the comments in the markdown do not reach the page", () => {
    const html = post(blog, "second-post").html;
    assert.ok(!html.includes("comment that must not show"), "no comment text");
    assert.ok(!html.includes("&lt;!--"), "no escaped comment either");
    assert.ok(!post(blog, "first-post").html.includes("src:"), "the first article's comment is gone too");
  });

  await check("a figure is an img of the SVG beside the articles; a table and code render", () => {
    const html = post(blog, "second-post").html;
    assert.ok(html.includes('<img src="/blog/figures/byte-layout.svg"'), "the figure's address");
    assert.ok(html.includes('<div class="table-wrap" tabindex="0"><table>'), "the table in its scrolling box");
    assert.ok(html.includes("<pre><code>"), "the code block");
  });

  await check("an article page has its own title, canonical, Open Graph, date and heading", () => {
    const html = renderArticlePage(template, post(blog, "first-post"), BASE_URL);
    assert.ok(html.includes("<title>The first post | Rodeo blog</title>"), "the title");
    assert.ok(html.includes(`<link rel="canonical" href="${BASE_URL}/blog/first-post" />`), "the canonical");
    assert.ok(html.includes('<meta property="og:type" content="article" />'), "the article type");
    assert.ok(html.includes('<meta name="description" content="The first article&#39;s summary, which a search engine shows." />'), "the description");
    assert.ok(html.includes('<time datetime="2026-11-02">2 November 2026</time>'), "the date");
    assert.ok(html.includes("<h1>The first post</h1>"), "the heading from the front matter");
    assert.ok(!html.includes('name="robots" content="noindex"'), "a published article is indexed");
    assert.ok(html.includes('"@type":"BlogPosting"'), "structured data");
  });

  await check("a draft page is marked and is not indexed; the Draft label shows", () => {
    const html = renderArticlePage(template, post(blog, "hidden-draft"), BASE_URL);
    assert.ok(html.includes('name="robots" content="noindex"'), "noindex");
    assert.ok(html.includes('<span class="b-draft">Draft</span>'), "the Draft label");
  });

  await check("the title's special characters are escaped in the page and the feed", () => {
    const html = renderArticlePage(template, post(blog, "second-post"), BASE_URL);
    assert.ok(html.includes("<title>Fish &amp; chips: a second post | Rodeo blog</title>"), "the title in the page");
    const feed = blogFeedXml(visiblePosts(blog, false), BASE_URL);
    assert.ok(feed.includes("<title>Fish &amp; chips: a second post</title>"), "the title in the feed");
  });

  await check("the index lists the visible articles newest first with dates and descriptions", () => {
    const html = renderIndexPage(template, visiblePosts(blog, false), BASE_URL);
    const at = (s: string) => html.indexOf(s);
    assert.ok(at("second-post") > 0 && at("first-post") > at("second-post"), "newest first");
    assert.ok(!html.includes("hidden-draft"), "no draft in production's list");
    assert.ok(html.includes('<time datetime="2026-12-01">1 December 2026</time>'), "a date");
    assert.ok(html.includes("<h1>Blog</h1>"), "the heading");
    const withDraft = renderIndexPage(template, visiblePosts(blog, true), BASE_URL);
    assert.ok(withDraft.includes("hidden-draft"), "the draft is listed in development");
  });

  await check("the feed is well-formed Atom with each article's date and the newest date on top", () => {
    const feed = blogFeedXml(visiblePosts(blog, false), BASE_URL);
    assertWellFormedXml(feed);
    // the checker itself must catch a broken file, or the passes above mean nothing
    assert.throws(() => assertWellFormedXml('<?xml version="1.0"?>\n<a><b></a>'), /matches its open tag/);
    assert.throws(() => assertWellFormedXml('<?xml version="1.0"?>\n<a>Fish & chips</a>'), /bare &/);
    assert.ok(feed.includes('xmlns="http://www.w3.org/2005/Atom"'), "the Atom namespace");
    assert.deepEqual(tagTexts(feed, "published"), ["2026-12-01T00:00:00Z", "2026-11-02T00:00:00Z"]);
    assert.equal(tagTexts(feed, "updated")[0], "2026-12-01T00:00:00Z", "the feed's own update is the newest article's date");
    assert.ok(!feed.includes("draft"), "no draft in the feed");
    assert.ok(feed.includes(`<link rel="alternate" href="${BASE_URL}/blog/first-post" />`), "an article link");
  });

  await check("an empty blog still has a well-formed feed and index", () => {
    const empty = buildBlog(new Map());
    assertWellFormedXml(blogFeedXml(visiblePosts(empty, false), BASE_URL));
    assert.ok(renderIndexPage(template, [], BASE_URL).includes("No articles yet."));
  });

  await check("the sitemap lists the index and each visible article with its date; not a draft", () => {
    const xml = blogSitemapXml(visiblePosts(blog, false), BASE_URL);
    assertWellFormedXml(xml);
    assert.equal(xml.split("<loc>").length - 1, 3, "the index and two articles");
    assert.ok(xml.includes(`<loc>${BASE_URL}/blog/second-post</loc><lastmod>2026-12-01</lastmod>`));
    assert.ok(!xml.includes("hidden-draft"));
  });

  await check("the 404 page is not indexed and links back to the blog", () => {
    const html = renderMissingPage(template);
    assert.ok(html.includes('name="robots" content="noindex"'));
    assert.ok(html.includes('href="/blog"'));
  });

  await check("the date is written as a day, a month and a year", () => {
    assert.equal(formatDate("2026-01-09"), "9 January 2026");
    assert.equal(formatDate("2026-12-31"), "31 December 2026");
  });

  await check("the page shows the shared header and footer, and the footer lists the blog", () => {
    const html = renderIndexPage(template, visiblePosts(blog, false), BASE_URL);
    assert.ok(html.includes('<nav class="site-foot-links"'), "the footer row");
    assert.ok(/<nav class="site-foot-links"[\s\S]*?<a href="\/blog">Blog<\/a>/.test(html), "the Blog link in the footer");
    assert.ok(html.includes('<nav class="site-links"'), "the header");
  });
}

/** One response from the server: its status, type, cache policy, redirect target and its body. */
interface Reply {
  status: number;
  type: string;
  cache: string;
  location: string | null;
  marker: string;
  body: string;
}

/**
 * Starts a server with the fixtures as the blog's folder and the given NODE_ENV, runs `fn` against it, and stops it.
 * The server reads its own template from a temporary web folder, filled the way the build fills it.
 */
async function withServer(nodeEnv: "development" | "production", fn: (base: string, ask: (path: string) => Promise<Reply>) => Promise<void>): Promise<void> {
  const port = 19000 + Math.floor(Math.random() * 1000);
  const base = `http://localhost:${port}`;
  const root = mkdtempSync(join(tmpdir(), "rodeo-blog-"));
  const webDist = join(root, "dist");
  const blogDirFixture = join(root, "blog");
  mkdirSync(webDist);
  mkdirSync(join(blogDirFixture, "figures"), { recursive: true });
  writeFileSync(join(webDist, "blog.html"), template);
  for (const [name, text] of FIXTURES) writeFileSync(join(blogDirFixture, name), text);
  writeFileSync(join(blogDirFixture, "figures", "byte-layout.svg"), `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>\n`);
  let log = "";

  const server: ChildProcess = spawn(process.execPath, ["src/index.ts"], {
    cwd: join(import.meta.dirname, ".."),
    env: { ...process.env, NODE_ENV: nodeEnv, PORT: String(port), DATA_DIR: root, PUBLIC_URL: base, WEB_DIST: webDist, BLOG_DIR: blogDirFixture },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout?.on("data", (d: Buffer) => (log += d.toString()));
  server.stderr?.on("data", (d: Buffer) => (log += d.toString()));

  /** A GET that does not follow redirects, so the test sees each one. */
  async function ask(path: string): Promise<Reply> {
    const res = await fetch(`${base}${path}`, { redirect: "manual" });
    return {
      status: res.status,
      type: res.headers.get("content-type") ?? "",
      cache: res.headers.get("cache-control") ?? "",
      location: res.headers.get("location"),
      marker: res.headers.get("x-openvwx-page") ?? "",
      body: await res.text(),
    };
  }

  try {
    let up = false;
    for (let i = 0; i < 100 && !up; i++) {
      try {
        await fetch(`${base}/`);
        up = true;
      } catch {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    if (!up) throw new Error(`the server did not start\n${log}`);
    await fn(base, ask);
  } finally {
    server.kill();
    rmSync(root, { recursive: true, force: true });
  }
}

async function serverPart(): Promise<void> {
  await withServer("development", async (base, ask) => {
    await check("development: GET /blog lists the articles and the draft, with the page's headers", async () => {
      const r = await ask("/blog");
      assert.equal(r.status, 200);
      assert.match(r.type, /^text\/html/);
      assert.equal(r.cache, "public, max-age=300");
      assert.equal(r.marker, "blog", "the service worker's marker");
      assert.ok(r.body.includes(`<link rel="canonical" href="${base}/blog" />`));
      assert.ok(r.body.includes("hidden-draft"), "the draft is listed in development");
    });

    await check("development: GET /blog/second-post serves the article with its figure", async () => {
      const r = await ask("/blog/second-post");
      assert.equal(r.status, 200);
      assert.ok(r.body.includes(`<link rel="canonical" href="${base}/blog/second-post" />`));
      assert.ok(r.body.includes('<img src="/blog/figures/byte-layout.svg"'));
    });

    await check("development: the draft's page is served, marked and not indexed, and not cached", async () => {
      const r = await ask("/blog/hidden-draft");
      assert.equal(r.status, 200);
      assert.equal(r.cache, "no-store");
      assert.ok(r.body.includes('name="robots" content="noindex"'));
    });

    await check("GET /blog/feed.xml is well-formed Atom with the right type and dates", async () => {
      const r = await ask("/blog/feed.xml");
      assert.equal(r.status, 200);
      assert.match(r.type, /^application\/atom\+xml/);
      assertWellFormedXml(r.body);
      assert.deepEqual(tagTexts(r.body, "published"), ["2026-12-10T00:00:00Z", "2026-12-01T00:00:00Z", "2026-11-02T00:00:00Z"]);
    });

    await check("GET /sitemap-blog.xml lists the index and every article with its date", async () => {
      const r = await ask("/sitemap-blog.xml");
      assert.equal(r.status, 200);
      assert.match(r.type, /^application\/xml/);
      assertWellFormedXml(r.body);
      assert.ok(r.body.includes(`<loc>${base}/blog/first-post</loc><lastmod>2026-11-02</lastmod>`));
    });

    await check("GET /sitemap.xml lists the blog's sitemap", async () => {
      const r = await ask("/sitemap.xml");
      assert.equal(r.status, 200);
      assert.ok(r.body.includes(`<loc>${base}/sitemap-blog.xml</loc>`));
    });

    await check("GET /llms.txt names the blog", async () => {
      const r = await ask("/llms.txt");
      assert.ok(r.body.includes(`(${base}/blog)`));
    });

    await check("GET /blog/figures/byte-layout.svg serves the SVG; another name is a 404", async () => {
      const r = await ask("/blog/figures/byte-layout.svg");
      assert.equal(r.status, 200);
      assert.equal(r.type, "image/svg+xml; charset=utf-8");
      const missing = await ask("/blog/figures/none.svg");
      assert.equal(missing.status, 404);
    });

    await check("GET /blog/nope is a 404 page that links back, not cached", async () => {
      const r = await ask("/blog/nope");
      assert.equal(r.status, 404);
      assert.equal(r.cache, "no-store");
      assert.ok(r.body.includes('href="/blog"'));
      assert.ok(r.body.includes('name="robots" content="noindex"'));
    });

    await check("GET /blog/ and GET /blog.html redirect to /blog", async () => {
      for (const path of ["/blog/", "/blog.html"]) {
        const r = await ask(path);
        assert.equal(r.status, 301, path);
        assert.equal(r.location, "/blog", path);
      }
    });

    await check("the article's address in upper case redirects to the lower-case one", async () => {
      const r = await ask("/blog/Second-Post");
      assert.equal(r.status, 301);
      assert.equal(r.location, "/blog/second-post");
    });
  });

  await withServer("production", async (_base, ask) => {
    await check("production: a draft is a 404 and not listed; the published articles are served", async () => {
      const draft = await ask("/blog/hidden-draft");
      assert.equal(draft.status, 404);
      const index = await ask("/blog");
      assert.equal(index.status, 200);
      assert.ok(!index.body.includes("hidden-draft"), "no draft on the index");
      assert.ok(index.body.includes("second-post"));
      const article = await ask("/blog/first-post");
      assert.equal(article.status, 200);
      assert.equal(article.cache, "public, max-age=300");
    });

    await check("production: the feed and the sitemap leave the draft out", async () => {
      const feed = await ask("/blog/feed.xml");
      assert.ok(!feed.body.includes("hidden-draft"));
      assert.equal(tagTexts(feed.body, "published").length, 2);
      const sitemap = await ask("/sitemap-blog.xml");
      assert.ok(!sitemap.body.includes("hidden-draft"));
    });
  });
}

await unitPart();
if (process.argv.includes("--server")) await serverPart();
console.log(failures === 0 ? "blog tests passed" : `${failures} blog test(s) failed`);
process.exitCode = failures === 0 ? 0 : 1;
