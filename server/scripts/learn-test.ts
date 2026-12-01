// Tests for the tutorials (src/learn.ts over docs/learn): node scripts/learn-test.ts
// The unit part builds tutorials from small sources given here and from the real docs/learn folder, and checks
// the front matter, the areas, each page's head, article, steps, pictures and related links, the index, the
// picture names, the sitemap, the search and the index route's list. With --server, a real server on a loopback
// port checks the routes, the redirects, the 404 page, the picture route and the headers.

import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fillSiteChrome } from "../../web/src/site/chrome.ts";
import {
  buildLearn,
  frontMatter,
  isPictureName,
  learnDir,
  learnIndexJson,
  learnSitemapXml,
  type Learn,
  renderLearnPage,
  renderMissingLearnPage,
  searchLearn,
  type Tutorial,
} from "../src/learn.ts";

const TEMPLATE_PATH = join(import.meta.dirname, "../../web/learn.html");
// the page as a visitor gets it: the shared header, footer and theme script filled in
const template = fillSiteChrome(readFileSync(TEMPLATE_PATH, "utf8"));
const BASE_URL = "http://x.test";
const REAL_DIR = learnDir();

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

/** A tutorial's file: its front matter lines, then its body. */
function source(fields: Record<string, string>, body: string): string {
  const lines = Object.entries(fields).map(([k, v]) => `${k}: ${v}`);
  return `---\n${lines.join("\n")}\n---\n\n${body}`;
}

/** The markdown files of a folder, as the server reads them. */
function readSources(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const name of readdirSync(dir)) if (/\.md$/i.test(name)) out.set(name, readFileSync(join(dir, name), "utf8"));
  return out;
}

const DRAW_BODY = `Drawing a box is the quickest way to block out a room.

## Steps

1. Choose **Rectangle (Basic)** from the tools.

   ![The tool palette with the rectangle picked](img/draw-a-box-1.webp)

2. Drag from one corner to the other.
3. Type the width in **Width**.

   ![The box, with its size](img/draw-a-box-2.webp)

## Tips

- Hold <kbd>⇧</kbd> to keep it square.
`;

/** Small tutorials for the checks: a how-to with two pictures and related links, a second in its area, and others. */
const SYNTH = new Map<string, string>([
  ["WRITING.md", "# Writing tutorials\n\nThis has no front matter, so it is not a tutorial.\n"],
  ["plain.md", "# Not a tutorial\n"],
  ["untitled.md", source({ summary: "A file with no title is skipped." }, "Text.\n")],
  [
    "draw-a-box.md",
    source(
      {
        title: "Draw a box",
        summary: "Draw a box by dragging, or to an exact size by typing its width and height.",
        kind: "how-to",
        area: "drawing",
        level: "beginner",
        time: "2 min",
        menu: "Modify › Convert › Convert to Group",
        tool: "Rectangle (Basic)",
        keywords: "rectangle, box, square, draw",
        related: "join-two-lines, missing-tutorial, draw-a-box",
      },
      DRAW_BODY,
    ),
  ],
  [
    "draw-a-circle.md",
    source(
      { title: "Draw a circle", summary: "Draw a circle from its centre and radius.", kind: "mini", area: "drawing", time: "1 min", keywords: "circle, round, radius" },
      "A circle is drawn from its centre.\n\n## Steps\n\n1. Choose **Circle**.\n",
    ),
  ],
  [
    "join-two-lines.md",
    source(
      { title: "Join two lines at a corner", summary: "Join two lines so they meet at one point.", kind: "mini", area: "editing", time: "1 min", keywords: "join, corner, lines" },
      "Two lines that meet at a corner. Use the box tool for a wall of a room.\n\n## Steps\n\n1. Select both lines.\n2. Choose **Modify › Join**.\n",
    ),
  ],
  [
    "measure-a-wall.md",
    source(
      { title: "Measure a wall", summary: "Read the length of a wall with the dimension tool.", kind: "concept", area: "text-dimensions", time: "1 min", keywords: "dimension, measure, length" },
      "A dimension line reads the length of a wall. It is a line of text about tools.\n\n![A concept picture](img/measure-a-wall-1.webp)\n",
    ),
  ],
  [
    "start-here.md",
    source(
      { title: "Start here", summary: "Open a new drawing and find your way round.", kind: "tutorial", area: "getting-started", time: "10 min", keywords: "start, first, new drawing" },
      "Your first drawing.\n\n## Steps\n\n1. Choose **File › New**.\n",
    ),
  ],
]);

/** The page's JSON-LD block, parsed: its graph. */
function graphOf(html: string): Record<string, unknown>[] {
  const m = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html);
  assert.ok(m, "a JSON-LD block");
  return (JSON.parse(m[1]) as { "@graph": Record<string, unknown>[] })["@graph"];
}

/** The tutorial with a slug, or a failure saying there is none. */
function tutorialOf(learn: Learn, slug: string): Tutorial {
  const t = learn.tutorials.get(slug);
  assert.ok(t, `no tutorial ${slug}`);
  return t;
}

/** The links a page's related list holds. */
function relatedLinks(html: string): string[] {
  const section = /<section class="l-related"[\s\S]*?<\/section>/.exec(html)?.[0] ?? "";
  return [...section.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);
}

async function unitPart(): Promise<void> {
  const learn = buildLearn(SYNTH);
  const box = tutorialOf(learn, "draw-a-box");

  await check("a tutorial is a file with a title in its front matter: no front matter, or no title, is skipped", () => {
    assert.deepEqual([...learn.tutorials.keys()].sort(), ["draw-a-box", "draw-a-circle", "join-two-lines", "measure-a-wall", "start-here"]);
  });

  await check("front matter: key and value lines, lower-case keys, quotes taken off; no front matter is null", () => {
    const fm = frontMatter('---\nTitle: "Hello: there"\nkeywords: a, b\n---\nBody line\n');
    assert.ok(fm);
    assert.equal(fm.fields.get("title"), "Hello: there");
    assert.equal(fm.body, "Body line\n");
    assert.equal(frontMatter("# Just a heading\n"), null);
    assert.equal(frontMatter("---\ntitle: never closed\n"), null);
  });

  await check("comma-separated fields are lists: keywords and related, with the missing and the self links kept in the list", () => {
    assert.deepEqual(box.keywords, ["rectangle", "box", "square", "draw"]);
    assert.deepEqual(box.related, ["join-two-lines", "missing-tutorial", "draw-a-box"]);
  });

  await check("the areas run in WRITING.md's order, each with a heading, and only areas with tutorials are shown", () => {
    assert.deepEqual(
      learn.areas.map((a) => a.id),
      ["getting-started", "drawing", "editing", "text-dimensions"],
    );
    assert.equal(learn.areas[1].title, "Drawing");
    assert.equal(learn.areas[3].title, "Text and dimensions");
    assert.deepEqual(
      learn.areas[1].tutorials.map((t) => t.slug),
      ["draw-a-box", "draw-a-circle"],
      "by title within an area",
    );
  });

  await check("a page has its title, description, canonical address and og:image (the first picture)", () => {
    const html = renderLearnPage(template, learn, box, BASE_URL);
    assert.ok(html.includes("<title>Draw a box | Rodeo tutorials</title>"), "title");
    assert.equal(html.split("<title>").length - 1, 1, "one title");
    assert.ok(html.includes(`<meta name="description" content="Draw a box by dragging, or to an exact size by typing its width and height." />`), "description");
    assert.ok(html.includes(`<link rel="canonical" href="${BASE_URL}/learn/draw-a-box" />`), "canonical");
    assert.ok(html.includes(`<meta property="og:image" content="${BASE_URL}/learn/img/draw-a-box-1.webp" />`), "og:image");
  });

  await check("the article has one h1 (the title), the summary as the lead, and the facts line", () => {
    const html = renderLearnPage(template, learn, box, BASE_URL);
    assert.equal((html.match(/<h1[\s>]/g) ?? []).length, 1, "one h1");
    assert.ok(html.includes('<h1>Draw a box</h1>'), "the title");
    assert.ok(html.includes('<p class="l-lead">Draw a box by dragging'), "the summary");
    assert.ok(html.includes('<p class="l-facts"><span class="l-tag">How-to</span><span>Beginner</span><span>2 min</span>'), "the facts");
    assert.ok(html.includes('Menu: <span class="l-path">Modify › Convert › Convert to Group</span>'), "the menu path");
    assert.ok(html.includes('Tool: <span class="l-path">Rectangle (Basic)</span>'), "the tool");
  });

  await check("a how-to's JSON-LD is a HowTo with one step per numbered item, the picture on the steps that have one, and the time", () => {
    const graph = graphOf(renderLearnPage(template, learn, box, BASE_URL));
    const howTo = graph.find((g) => g["@type"] === "HowTo") as { step: { text: string; image?: string }[]; totalTime: string; name: string };
    assert.ok(howTo, "a HowTo");
    assert.equal(howTo.name, "Draw a box");
    assert.equal(howTo.totalTime, "PT2M");
    assert.deepEqual(
      howTo.step.map((s) => s.text),
      ["Choose Rectangle (Basic) from the tools.", "Drag from one corner to the other.", "Type the width in Width."],
    );
    assert.equal(howTo.step[0].image, `${BASE_URL}/learn/img/draw-a-box-1.webp`);
    assert.equal(howTo.step[1].image, undefined, "no picture on step 2");
    assert.equal(howTo.step[2].image, `${BASE_URL}/learn/img/draw-a-box-2.webp`);
    const crumbs = graph.find((g) => g["@type"] === "BreadcrumbList") as { itemListElement: unknown[] };
    assert.equal(crumbs.itemListElement.length, 4, "Rodeo, Tutorials, the area and the title");
  });

  await check("a concept is an Article, not a HowTo", () => {
    const graph = graphOf(renderLearnPage(template, learn, tutorialOf(learn, "measure-a-wall"), BASE_URL));
    assert.ok(graph.some((g) => g["@type"] === "Article"), "an Article");
    assert.ok(!graph.some((g) => g["@type"] === "HowTo"), "no HowTo");
    const html = renderLearnPage(template, learn, tutorialOf(learn, "measure-a-wall"), BASE_URL);
    assert.ok(html.includes(`content="${BASE_URL}/learn/img/measure-a-wall-1.webp"`), "its picture is the og:image");
  });

  await check("picture srcs are rewritten to /learn/img/, and a picture alone is a figure", () => {
    const html = renderLearnPage(template, learn, box, BASE_URL);
    assert.ok(
      html.includes('<figure class="md-figure"><img src="/learn/img/draw-a-box-1.webp" alt="The tool palette with the rectangle picked" loading="lazy" decoding="async"></figure>'),
      "the first figure",
    );
    assert.ok(!html.includes('src="img/'), "no picture left at a relative address");
  });

  await check("related links only for tutorials that exist, and never the page itself", () => {
    const html = renderLearnPage(template, learn, box, BASE_URL);
    assert.deepEqual(relatedLinks(html), ["/learn/join-two-lines"]);
    assert.ok(!html.includes("missing-tutorial"), "the missing one is not linked");
  });

  await check("previous and next links run within the area, and none past its ends", () => {
    const first = renderLearnPage(template, learn, box, BASE_URL);
    assert.ok(first.includes('class="g-pager-next" href="/learn/draw-a-circle"'), "next in the area");
    assert.ok(!first.includes("g-pager-prev"), "no previous before the first");
    const second = renderLearnPage(template, learn, tutorialOf(learn, "draw-a-circle"), BASE_URL);
    assert.ok(second.includes('class="g-pager-prev" href="/learn/draw-a-box"'), "previous in the area");
    assert.ok(!second.includes("g-pager-next"), "no next past the last");
    const alone = renderLearnPage(template, learn, tutorialOf(learn, "join-two-lines"), BASE_URL);
    assert.ok(!alone.includes("g-pager"), "no pager when the area has one tutorial");
  });

  await check("the index groups the tutorials by area in order, shows no empty area, and links every tutorial", () => {
    const html = renderLearnPage(template, learn, null, BASE_URL);
    assert.ok(html.includes("<title>Rodeo tutorials: short step-by-step guides with pictures</title>"), "title");
    assert.ok(html.includes(`<link rel="canonical" href="${BASE_URL}/learn" />`), "canonical");
    const at = (id: string) => html.indexOf(`<section class="l-area" id="${id}">`);
    assert.ok(at("getting-started") >= 0 && at("getting-started") < at("drawing"), "getting started first");
    assert.ok(at("drawing") < at("editing") && at("editing") < at("text-dimensions"), "areas in order");
    assert.equal(at("rendering"), -1, "no empty area");
    for (const t of learn.ordered) assert.ok(html.includes(`href="${t.path}"`), `${t.slug} on the index`);
    assert.ok(!html.includes("g-pager"), "no pager on the index");
  });

  await check("the sidebar lists the areas, linking to their section of the index, and not every tutorial", () => {
    const html = renderLearnPage(template, learn, box, BASE_URL);
    const side = /<nav class="g-side" aria-label="Tutorial areas">([\s\S]*?)<\/nav>/.exec(html)?.[1] ?? "";
    assert.ok(side.includes('<a href="/learn#drawing" class="l-current">Drawing</a>'), "the page's area is marked");
    assert.ok(side.includes('<a href="/learn#editing">Editing</a>'), "another area");
    assert.ok(!side.includes("/learn/"), "no tutorial links in the sidebar");
  });

  await check("a page's text is escaped in the head, and the JSON-LD cannot end its script", () => {
    const odd = buildLearn(
      new Map([["odd.md", source({ title: "Fish & <chips>", summary: "a </script><b> c", kind: "mini", area: "drawing" }, "Text.\n")]]),
    );
    const html = renderLearnPage(template, odd, tutorialOf(odd, "odd"), BASE_URL);
    assert.ok(html.includes("<title>Fish &amp; &lt;chips&gt; | Rodeo tutorials</title>"), "escaped title");
    assert.ok(!html.includes("</script><b>"), "no script break-out");
  });

  await check("picture names: a lower-case name with a dash or digit, and webp, png or jpg; no folders, dots or other types", () => {
    for (const ok of ["draw-a-box-1.webp", "a.png", "x9.jpg", "1-a.webp"]) assert.ok(isPictureName(ok), ok);
    for (const bad of ["../x.webp", "a/b.webp", "a.gif", "a.webp.php", "A.webp", "-x.webp", "..webp", "a..webp", "a.webp/", "", "x y.png"]) {
      assert.ok(!isPictureName(bad), `refused: ${bad}`);
    }
  });

  await check("the missing-tutorial page links back to the index and asks not to be indexed", () => {
    const html = renderMissingLearnPage(template, learn);
    assert.ok(html.includes('href="/learn"'), "a link back");
    assert.ok(html.includes('name="robots" content="noindex"'), "noindex");
    assert.ok(html.includes("This tutorial is not here"), "the note");
  });

  await check("the sitemap lists the index and every tutorial, and nothing else", () => {
    const xml = learnSitemapXml(learn, BASE_URL);
    const locs = [...xml.matchAll(/<loc>([^<]*)<\/loc>/g)].map((m) => m[1]).sort();
    assert.deepEqual(locs, [`${BASE_URL}/learn`, ...learn.ordered.map((t) => `${BASE_URL}${t.path}`)].sort());
    assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>'), "an XML declaration");
  });

  await check("the index route's list has every tutorial, in the index's order, with absolute addresses", () => {
    const list = learnIndexJson(learn, BASE_URL).tutorials;
    assert.equal(list.length, learn.ordered.length);
    assert.deepEqual(
      list.map((t) => t.slug),
      ["start-here", "draw-a-box", "draw-a-circle", "join-two-lines", "measure-a-wall"],
    );
    assert.ok(list.every((t) => t.url.startsWith(BASE_URL)), "every address is on the site");
  });

  await check("search: a word in the title ranks above one only in the body; the best come first", () => {
    const pair = buildLearn(
      new Map([
        ["rect.md", source({ title: "Rectangle tool", summary: "Draw things.", kind: "mini", area: "drawing" }, "Text.\n")],
        ["body.md", source({ title: "Lights", summary: "Light things.", kind: "mini", area: "drawing" }, "Use the rectangle tool here.\n")],
      ]),
    );
    const hits = searchLearn(pair, "rectangle", 3, BASE_URL);
    assert.deepEqual(hits.map((h) => h.slug), ["rect", "body"]);
  });

  await check("search: a word from the title ranks the box tutorial first, respects the limit, and an empty query finds nothing", () => {
    const hits = searchLearn(learn, "box", 3, BASE_URL);
    assert.equal(hits[0].slug, "draw-a-box");
    assert.equal(hits[0].url, `${BASE_URL}/learn/draw-a-box`);
    assert.equal(searchLearn(learn, "box", 1, BASE_URL).length, 1, "limit 1");
    assert.equal(searchLearn(learn, "", 3, BASE_URL).length, 0, "empty");
    assert.equal(searchLearn(learn, "  a  ", 3, BASE_URL).length, 0, "one letter is not a word");
    assert.equal(searchLearn(learn, "zebra", 3, BASE_URL).length, 0, "no match");
  });

  await check("search results strip picture lines from the text, and carry the menu and tool when there are some", () => {
    const hit = searchLearn(learn, "box", 3, BASE_URL)[0];
    assert.ok(!hit.text.includes("!["), "no picture lines");
    assert.ok(!hit.text.includes("title: Draw a box"), "no front matter");
    assert.ok(hit.text.includes("Drawing a box is the quickest way"), "the body");
    assert.equal(hit.menu, "Modify › Convert › Convert to Group");
    assert.equal(hit.tool, "Rectangle (Basic)");
    const join = searchLearn(learn, "corner", 3, BASE_URL).find((h) => h.slug === "join-two-lines");
    assert.ok(join);
    assert.equal(join.menu, null, "no menu: null");
    assert.equal(join.tool, null, "no tool: null");
  });

  await check("search text is at most 6,000 characters", () => {
    const long = buildLearn(new Map([["long.md", source({ title: "Long box", summary: "A long one.", kind: "how-to", area: "drawing" }, "box ".repeat(2000))]]));
    assert.equal(searchLearn(long, "box", 1, BASE_URL)[0].text.length, 6000);
  });

  await check("the real docs/learn folder: WRITING.md is not a tutorial, and the sun path tutorial is", () => {
    const real = buildLearn(readSources(REAL_DIR));
    assert.ok(!real.tutorials.has("writing"), "WRITING.md skipped");
    assert.ok(real.tutorials.has("make-a-sun-path-diagram"), "the sun path tutorial");
  });

  await check("the real tutorial: its HowTo has the steps the file numbers, with a picture where the file shows one", () => {
    const real = buildLearn(readSources(REAL_DIR));
    const t = tutorialOf(real, "make-a-sun-path-diagram");
    const file = readFileSync(join(REAL_DIR, "make-a-sun-path-diagram.md"), "utf8");
    const section = file.split("## Steps\n")[1].split(/\n## /)[0];
    const items = section.split(/\n(?=\d+\. )/).filter((i) => /^\d+\. /.test(i));
    const expected = items.map((i) => /!\[/.test(i));
    const graph = graphOf(renderLearnPage(template, real, t, BASE_URL));
    const howTo = graph.find((g) => g["@type"] === "HowTo") as { step: { image?: string }[] };
    assert.equal(howTo.step.length, items.length, "steps");
    assert.deepEqual(
      howTo.step.map((s) => s.image !== undefined),
      expected,
      "pictures on the steps",
    );
    assert.ok(renderLearnPage(template, real, t, BASE_URL).includes(`<meta property="og:image" content="${BASE_URL}/learn/img/make-a-sun-path-diagram-1.webp" />`));
  });

  await check("the real pictures are on disk, and the related links are only the tutorials that exist", () => {
    const real = buildLearn(readSources(REAL_DIR));
    for (const t of real.ordered) {
      for (const p of t.pictures) assert.ok(existsSync(join(REAL_DIR, "img", p.replace("/learn/img/", ""))), `${t.slug}: ${p}`);
      const html = renderLearnPage(template, real, t, BASE_URL);
      const expected = t.related.filter((s) => real.tutorials.has(s) && s !== t.slug).map((s) => `/learn/${s}`);
      assert.deepEqual(relatedLinks(html), expected, t.slug);
    }
  });

  await check("the real search finds the sun path tutorial first, and the real index lists it under Studies", () => {
    const real = buildLearn(readSources(REAL_DIR));
    const hits = searchLearn(real, "sun path", 3, BASE_URL);
    assert.equal(hits[0]?.slug, "make-a-sun-path-diagram");
    assert.ok(renderLearnPage(template, real, null, BASE_URL).includes('<section class="l-area" id="studies">'));
    assert.ok(learnSitemapXml(real, BASE_URL).includes(`<loc>${BASE_URL}/learn/make-a-sun-path-diagram</loc>`));
  });

  await check("everyday questions find their tutorial among the top three, also by a word the title does not use", () => {
    const real = buildLearn(readSources(REAL_DIR));
    for (const [query, slug] of [
      ["add a symbol", "place-a-symbol-from-resources"],
      ["print to pdf", "publish-sheets-to-pdf"],
      ["how do I draw a rectangle", "draw-a-rectangle"],
      ["export to dxf for autocad", "export-dxf-for-autocad"],
    ] as const) {
      assert.ok(searchLearn(real, query, 3, BASE_URL).some((h) => h.slug === slug), `${query} finds ${slug}`);
    }
  });

}

/** One response from the server: its status, redirect target, type, cache policy and body. */
interface Reply {
  status: number;
  location: string | null;
  type: string;
  cache: string;
  body: string;
  marker: string;
}

async function serverPart(): Promise<void> {
  const port = 19000 + Math.floor(Math.random() * 1000);
  const base = `http://localhost:${port}`;
  const root = mkdtempSync(join(tmpdir(), "rodeo-learn-"));
  const webDist = join(root, "dist");
  mkdirSync(webDist);
  writeFileSync(join(webDist, "learn.html"), template);
  writeFileSync(join(webDist, "guide.html"), fillSiteChrome(readFileSync(join(import.meta.dirname, "../../web/guide.html"), "utf8")));
  let log = "";

  // the default LEARN_DIR: the server reads docs/learn in this repository
  const server: ChildProcess = spawn(process.execPath, ["src/index.ts"], {
    cwd: join(import.meta.dirname, ".."),
    env: { ...process.env, NODE_ENV: "development", PORT: String(port), DATA_DIR: root, PUBLIC_URL: base, WEB_DIST: webDist },
    stdio: ["ignore", "pipe", "pipe"],
  });
  server.stdout?.on("data", (d: Buffer) => (log += d.toString()));
  server.stderr?.on("data", (d: Buffer) => (log += d.toString()));

  /** A GET that does not follow redirects, so the test sees each one. */
  async function ask(path: string): Promise<Reply> {
    const res = await fetch(`${base}${path}`, { redirect: "manual" });
    return {
      status: res.status,
      location: res.headers.get("location"),
      type: res.headers.get("content-type") ?? "",
      cache: res.headers.get("cache-control") ?? "",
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

    const real = buildLearn(readSources(REAL_DIR));
    const sun = tutorialOf(real, "make-a-sun-path-diagram");

    await check("GET /learn serves the index: its canonical, headers and cache policy", async () => {
      const r = await ask("/learn");
      assert.equal(r.status, 200);
      assert.match(r.type, /^text\/html/);
      assert.equal(r.cache, "public, max-age=300");
      assert.equal(r.marker, "learn", "the service worker's marker");
      assert.ok(r.body.includes(`<link rel="canonical" href="${base}/learn" />`));
    });

    await check("GET /learn/make-a-sun-path-diagram serves the tutorial with its canonical address and HowTo", async () => {
      const r = await ask("/learn/make-a-sun-path-diagram");
      assert.equal(r.status, 200);
      assert.ok(r.body.includes(`<link rel="canonical" href="${base}/learn/make-a-sun-path-diagram" />`));
      assert.ok(r.body.includes(`<h1>${sun.title}</h1>`));
      assert.ok(r.body.includes('"@type":"HowTo"'));
      assert.ok(r.body.includes(`src="/learn/img/make-a-sun-path-diagram-1.webp"`));
    });

    await check("GET /learn/ and GET /learn.html redirect to /learn", async () => {
      for (const path of ["/learn/", "/learn.html"]) {
        const r = await ask(path);
        assert.equal(r.status, 301, path);
        assert.equal(r.location, "/learn", path);
      }
    });

    await check("GET /learn/Make-A-Sun-Path-Diagram, the .md name and the trailing slash redirect to the canonical address", async () => {
      for (const path of ["/learn/Make-A-Sun-Path-Diagram", "/learn/make-a-sun-path-diagram.md", "/learn/make-a-sun-path-diagram/"]) {
        const r = await ask(path);
        assert.equal(r.status, 301, path);
        assert.equal(r.location, "/learn/make-a-sun-path-diagram", path);
      }
    });

    await check("GET /learn/nope is a 404 page that links back to /learn, not cached", async () => {
      const r = await ask("/learn/nope");
      assert.equal(r.status, 404);
      assert.equal(r.cache, "no-store");
      assert.match(r.type, /^text\/html/);
      assert.ok(r.body.includes("This tutorial is not here"));
      assert.ok(r.body.includes('href="/learn"'));
    });

    await check("every tutorial is served (200) at its address", async () => {
      for (const t of real.ordered) assert.equal((await ask(t.path)).status, 200, t.path);
    });

    await check("a picture is served with its type and a day's cache; a name outside the rule is a 404", async () => {
      const r = await fetch(`${base}/learn/img/make-a-sun-path-diagram-1.webp`);
      assert.equal(r.status, 200);
      assert.equal(r.headers.get("content-type"), "image/webp");
      assert.equal(r.headers.get("cache-control"), "public, max-age=86400");
      assert.ok(Buffer.from(await r.arrayBuffer()).length > 0);
      for (const path of ["/learn/img/..%2F..%2Fsrc%2Fconfig.ts", "/learn/img/..%2Fx.webp", "/learn/img/nope.gif", "/learn/img/make-a-sun-path-diagram-1.gif", "/learn/img/%2e%2e%2F.env"]) {
        assert.equal((await ask(path)).status, 404, path);
      }
    });

    await check("GET /sitemap-learn.xml lists every tutorial, and the sitemap index names it", async () => {
      const r = await ask("/sitemap-learn.xml");
      assert.equal(r.status, 200);
      assert.match(r.type, /^application\/xml/);
      assert.ok(r.body.includes(`<loc>${base}/learn/make-a-sun-path-diagram</loc>`));
      assert.equal(r.body.split("<loc>").length - 1, real.ordered.length + 1);
      const index = await ask("/sitemap.xml");
      assert.ok(index.body.includes(`${base}/sitemap-learn.xml`));
    });

    await check("llms.txt has a Tutorials section that links the index and each tutorial", async () => {
      const r = await ask("/llms.txt");
      assert.ok(r.body.includes("## Tutorials"));
      assert.ok(r.body.includes(`[Tutorials](${base}/learn)`));
      assert.ok(r.body.includes(`(${base}/learn/make-a-sun-path-diagram)`));
    });

    await check("GET /api/learn/search answers the question, never cached; an empty query has no results", async () => {
      const r = await ask("/api/learn/search?q=sun+path&limit=2");
      assert.equal(r.status, 200);
      assert.equal(r.cache, "no-store");
      const body = JSON.parse(r.body) as { results: { slug: string; url: string; text: string }[] };
      assert.equal(body.results[0].slug, "make-a-sun-path-diagram");
      assert.equal(body.results[0].url, `${base}/learn/make-a-sun-path-diagram`);
      assert.ok(!body.results[0].text.includes("!["), "no picture lines in the text");
      assert.ok(body.results.length <= 2);
      const empty = JSON.parse((await ask("/api/learn/search?q=")).body) as { results: unknown[] };
      assert.deepEqual(empty.results, []);
    });

    await check("GET /api/learn/index lists every tutorial, cached for five minutes", async () => {
      const r = await ask("/api/learn/index");
      assert.equal(r.status, 200);
      assert.equal(r.cache, "public, max-age=300");
      const body = JSON.parse(r.body) as { tutorials: { slug: string }[] };
      assert.equal(body.tutorials.length, real.ordered.length);
    });

    await check("the guide's header links to the tutorials", async () => {
      const r = await ask("/guide");
      assert.ok(r.body.includes('<a href="/learn">Tutorials</a>'));
    });
  } finally {
    server.kill();
    rmSync(root, { recursive: true, force: true });
  }
}

await unitPart();
if (process.argv.includes("--server")) await serverPart();
console.log(failures === 0 ? "learn tests passed" : `${failures} learn test(s) failed`);
process.exitCode = failures === 0 ? 0 : 1;
