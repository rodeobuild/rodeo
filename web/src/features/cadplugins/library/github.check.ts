// Checks the GitHub library fetch logic (github.ts) and the starter list (entries.ts). No network: every
// jsDelivr answer and file body comes from a fake fetch below. Run from web/:
//   npx tsx src/features/cadplugins/library/github.check.ts

import { choose, download, installFromGitHub, listFiles, parseRepo, planGitHub, pluginRoot, type Fetch, type RepoSource } from "./github.ts";
import { LIBRARY } from "./entries.ts";

let passed = 0;
function ok(cond: unknown, what: string): void {
  if (!cond) throw new Error(`FAILED: ${what}`);
  passed++;
}
function eq(what: string, actual: unknown, expected: unknown): void {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error(`FAILED: ${what}\n  got      ${a}\n  expected ${b}`);
  passed++;
}
async function rejects(what: string, run: () => Promise<unknown>, includes: string): Promise<void> {
  try {
    await run();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!msg.includes(includes)) throw new Error(`FAILED: ${what}\n  message was: ${msg}\n  expected to include: ${includes}`);
    passed++;
    return;
  }
  throw new Error(`FAILED: ${what}: it did not throw`);
}

// ---------- a fake jsDelivr and CDN ----------

const SHA = "1".repeat(40);
const SHA2 = "2".repeat(40);
const json = (body: unknown, status = 200): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const notFound = (message: string): Response => json({ status: 404, message }, 404);
const api = (owner: string, repo: string, tail: string): string => `https://data.jsdelivr.com/v1/packages/gh/${owner}/${repo}${tail}`;
const listing = (version: string, files: [string, number][]): Response =>
  json({ type: "gh", name: "x", version, files: files.map(([name, size]) => ({ name, size, hash: "h" })), links: {} });

const TOOL: [string, number][] = [
  ["/src/tool.rb", 1000],
  ["/src/tool/main.rb", 2000],
  ["/src/tool/ui.html", 300],
  ["/src/tool/ui.css", 100],
  ["/src/tool/icon.png", 500],
  ["/src/tool/extra.js", 50],
  ["/src/tool/lib.dll", 10],
  ["/src/tool/secret.rbe", 10],
  ["/src/tool/huge.json", 3 * 1024 * 1024],
  ["/src/.hidden.rb", 10],
  ["/src/tool/broken.rb", 400],
  ["/src/other/tool.gh", 10],
  ["/README.md", 10],
  ["/docs/readme.txt", 10],
  ["/docs/picture.png", 10],
];

const routes = new Map<string, () => Response>([
  [api("Owner1", "tool-repo", `@${SHA}?structure=flat`), () => listing(SHA, TOOL)],
  [api("Owner1", "tool-repo", "/resolved?specifier=latest"), () => json({ type: "gh", version: null, links: {} })],
  [api("Owner1", "tool-repo", "@main?structure=flat"), () => listing("main", TOOL)],
  [api("Owner1", "tags", "/resolved?specifier=latest"), () => json({ type: "gh", version: "v2.0.0", links: {} })],
  [api("Owner1", "tags", "@v2.0.0?structure=flat"), () => listing("v2.0.0", [["/a.lsp", 1]])],
  [api("Owner1", "notags", "/resolved?specifier=latest"), () => json({ type: "gh", version: null, links: {} })],
  [api("Owner1", "notags", "@main?structure=flat"), () => listing("main", [["/a.lsp", 1]])],
  [api("Owner1", "trunkonly", "/resolved?specifier=latest"), () => json({ type: "gh", version: null, links: {} })],
  [api("Owner1", "missing", "/resolved?specifier=latest"), () => notFound("Couldn't fetch versions for Owner1/missing.")],
  [api("Owner1", "tool-repo", `@${SHA2}?structure=flat`), () => notFound(`Couldn't find version ${SHA2} for Owner1/tool-repo. Make sure you use a specific version number.`)],
  [api("Owner1", "broken", `@${SHA}?structure=flat`), () => json({ status: 500 }, 500)],
  [api("Owner1", "odd", `@${SHA}?structure=flat`), () => listing(SHA, [["/a%b.lsp", 1], ["/ok.lsp", 1], ["/x/y#z.lsp", 1]])],
  [api("Owner1", "docs-only", `@${SHA}?structure=flat`), () => listing(SHA, [["/README.md", 1], ["/img/a.png", 1]])],
  [api("Owner1", "lisp-repo", `@${SHA}?structure=flat`), () => listing(SHA, [["/Support/glue.lsp", 1], ["/Support/x.dcl", 1], ["/tools/a.lsp", 1], ["/tools/dcl/b.dcl", 1], ["/tools/notes.txt", 1]])],
  [api("Owner1", "bytes", `@${SHA}?structure=flat`), () => listing(SHA, Array.from({ length: 25 }, (_, i) => [`/f${i}.lsp`, 1024 * 1024] as [string, number]))],
  [api("Owner1", "many", `@${SHA}?structure=flat`), () => listing(SHA, Array.from({ length: 401 }, (_, i) => [`/f${i}.lsp`, 10] as [string, number]))],
]);

/** A fake fetch: serves routes, and file bodies from the CDN (the body is the path, so names can be checked). */
function fakeFetch(log: string[] = []): Fetch {
  return async (url: string): Promise<Response> => {
    log.push(url);
    if (url.includes("zz-throw")) throw new TypeError("network down");
    const route = routes.get(url);
    if (route) return route();
    if (url.startsWith("https://cdn.jsdelivr.net/gh/")) {
      const tail = url.slice(url.indexOf("@") + 1);
      const slash = tail.indexOf("/");
      const path = decodeURIComponent(tail.slice(slash + 1));
      if (path.endsWith("broken.rb")) return new Response("gone", { status: 404 });
      return new Response(`body:${path}`);
    }
    return notFound(`Couldn't fetch versions for ${url}.`);
  };
}

const bodyOf = async (f: File): Promise<string> => new TextDecoder().decode(await f.arrayBuffer());
const src = (owner: string, repo: string, ref: string | null, path: string): RepoSource => ({ owner, repo, ref, path });

async function main(): Promise<void> {
  // ---------- parseRepo: the forms that are accepted ----------
  eq("owner/repo", parseRepo("owner/repo"), { owner: "owner", repo: "repo", ref: null, path: "" });
  eq("owner/repo/sub/folder", parseRepo("owner/repo/sub/folder"), { owner: "owner", repo: "repo", ref: null, path: "sub/folder" });
  eq("github link, repo only", parseRepo("https://github.com/owner/repo"), { owner: "owner", repo: "repo", ref: null, path: "" });
  eq("tree link with ref and folder", parseRepo("https://github.com/owner/repo/tree/abc123/sub/folder"), { owner: "owner", repo: "repo", ref: "abc123", path: "sub/folder" });
  eq("blob link to a file", parseRepo(`https://github.com/owner/repo/blob/${SHA}/path/file.lsp`), { owner: "owner", repo: "repo", ref: SHA, path: "path/file.lsp" });
  eq("short form with @ref", parseRepo("owner/repo@v1.2.0"), { owner: "owner", repo: "repo", ref: "v1.2.0", path: "" });
  eq("short form with folder and @sha", parseRepo(`owner/repo/sub@${SHA}`), { owner: "owner", repo: "repo", ref: SHA, path: "sub" });
  eq("surrounding spaces are ignored", parseRepo("  owner/repo  "), { owner: "owner", repo: "repo", ref: null, path: "" });
  eq("github.com without scheme", parseRepo("github.com/owner/repo"), { owner: "owner", repo: "repo", ref: null, path: "" });
  eq("www and .git suffix in a link", parseRepo("https://www.github.com/owner/repo.git"), { owner: "owner", repo: "repo", ref: null, path: "" });
  eq(".git suffix in the short form", parseRepo("owner/repo.git"), { owner: "owner", repo: "repo", ref: null, path: "" });
  eq("tree link with a ref and no folder", parseRepo("https://github.com/owner/repo/tree/main"), { owner: "owner", repo: "repo", ref: "main", path: "" });
  eq("trailing slash on a folder", parseRepo("owner/repo/sub/"), { owner: "owner", repo: "repo", ref: null, path: "sub" });
  eq("hyphens, dots and underscores in names", parseRepo("my-org/my_repo.name-2"), { owner: "my-org", repo: "my_repo.name-2", ref: null, path: "" });
  eq("a dot in an owner name is refused", parseRepo("my.org/repo"), null);
  eq("a folder with spaces and non-ASCII letters", parseRepo("owner/repo/Día_002/01 EJ"), { owner: "owner", repo: "repo", ref: null, path: "Día_002/01 EJ" });

  // ---------- parseRepo: refused ----------
  const refused: [string, string][] = [
    ["", "empty"],
    ["owner", "owner only"],
    ["owner/", "owner and a slash"],
    ["-bad/repo", "owner starting with a hyphen"],
    ["bad-/repo", "owner ending with a hyphen"],
    ["ow ner/repo", "space in owner"],
    ["owner/re po", "space in repo"],
    ["owner/repo/../x", "dot-dot folder"],
    ["owner/repo/a//b", "empty folder part"],
    ["owner/repo/./x", "dot folder"],
    ["owner/repo@", "empty ref"],
    ["owner/repo@../x", "ref with dot-dot"],
    ["owner/repo@a b", "space in ref"],
    ["owner/repo?tab=1", "query in short form"],
    ["https://gitlab.com/owner/repo", "not GitHub"],
    ["https://github.com/owner", "link without repo"],
    ["https://github.com/owner/repo/issues/1", "link to an issue"],
    ["https://github.com/owner/repo/blob/main", "blob with no file"],
    ["https://github.com/owner/repo/tree/", "tree with no ref"],
    ["https://github.com/owner/repo?tab=readme", "query in link"],
    ["owner/repo/sub@feature/x", "slash in the short-form ref"],
    ["owner/..", "repo named dot-dot"],
    ["owner/repo\nx", "control character"],
    ["owner/repo/a\\b", "backslash in folder"],
    ["owner/repo/a%20b", "percent in folder"],
    ["owner/repo/a#b", "hash in folder"],
    ["owner/repo@x@y", "two at-signs"],
    ["owner/repo/" + "a".repeat(320), "folder over 300 characters"],
  ];
  for (const [text, why] of refused) eq(`refused: ${why}`, parseRepo(text), null);

  // ---------- listFiles ----------
  const f = fakeFetch();
  const whole = await listFiles(src("Owner1", "tool-repo", SHA, ""), f);
  eq("listing at a SHA returns the ref it used", whole.ref, SHA);
  eq("listing returns every file, no leading slash", whole.files.length, TOOL.length);
  eq("listing keeps the size", whole.files.find((x) => x.path === "src/tool/huge.json")?.size, 3 * 1024 * 1024);
  const folder = await listFiles(src("Owner1", "tool-repo", SHA, "src/tool"), f);
  eq("a folder keeps its files and not a sibling with the same start", folder.files.map((x) => x.path).sort(), [
    "src/tool/broken.rb",
    "src/tool/extra.js",
    "src/tool/huge.json",
    "src/tool/icon.png",
    "src/tool/lib.dll",
    "src/tool/main.rb",
    "src/tool/secret.rbe",
    "src/tool/ui.css",
    "src/tool/ui.html",
  ]);
  const single = await listFiles(src("Owner1", "tool-repo", SHA, "src/tool.rb"), f);
  eq("a file path lists only that file", single.files.map((x) => x.path), ["src/tool.rb"]);
  await rejects("a folder with no files", () => listFiles(src("Owner1", "tool-repo", SHA, "nope"), f), "It has no files under nope.");
  await rejects("a repository that does not exist", () => listFiles(src("Owner1", "missing", null, ""), f), "That repository wasn't found on GitHub.");
  await rejects("a ref that does not exist", () => listFiles(src("Owner1", "tool-repo", SHA2, ""), f), `That version (${SHA2}) wasn't found in Owner1/tool-repo.`);
  await rejects("a server error on the listing", () => listFiles(src("Owner1", "broken", SHA, ""), f), "(HTTP 500)");
  const odd = await listFiles(src("Owner1", "odd", SHA, ""), f);
  eq("names with % or # are left out of the listing", odd.files.map((x) => x.path), ["ok.lsp"]);
  const latest = await listFiles(src("Owner1", "tags", null, ""), f);
  eq("no ref: the newest tag is used", latest.ref, "v2.0.0");
  const mainRef = await listFiles(src("Owner1", "notags", null, ""), f);
  eq("no ref and no tags: the main branch", mainRef.ref, "main");
  const noRef = await listFiles(src("Owner1", "tool-repo", null, "src/tool"), f);
  eq("no ref and a null latest tag: falls back to main", noRef.ref, "main");
  await rejects("no ref, no tags, no main or master", () => listFiles(src("Owner1", "trunkonly", null, ""), f), "no tag, and no main or master branch");
  await rejects("no ref for a missing repository", () => listFiles(src("Owner1", "missing", null, ""), f), "wasn't found on GitHub");
  const calls: string[] = [];
  await listFiles(src("Owner1", "tool-repo", SHA, ""), fakeFetch(calls));
  eq("the listing asks jsDelivr for the ref, with structure=flat", calls, [api("Owner1", "tool-repo", `@${SHA}?structure=flat`)]);
  await rejects("a network failure is a sentence", () => listFiles(src("Owner1", "zz-throw", SHA, ""), f), "Couldn't reach jsDelivr");

  // ---------- choose ----------
  const ch = choose(whole.files);
  const takeNames = ch.take.map((x) => x.path);
  eq("programs and their companions are taken", takeNames.sort(), [
    "src/other/tool.gh",
    "src/tool.rb",
    "src/tool/broken.rb",
    "src/tool/extra.js",
    "src/tool/icon.png",
    "src/tool/main.rb",
    "src/tool/ui.css",
    "src/tool/ui.html",
  ]);
  ok(ch.hasProgram, "a repository with a .rb program has a program");
  ok(!takeNames.includes("src/.hidden.rb") && !takeNames.includes("README.md"), "hidden files and READMEs are not taken");
  ok(!takeNames.includes("docs/readme.txt") && !takeNames.includes("docs/picture.png"), "companions in a folder with no program are not taken");
  ok(ch.left.some((l) => l.startsWith("src/tool/lib.dll: ") && /compiled/.test(l)), "a .dll is left out as compiled");
  ok(ch.left.some((l) => l.startsWith("src/tool/secret.rbe: ") && /encrypted/.test(l)), "a .rbe is left out as encrypted");
  ok(!ch.left.some((l) => l.startsWith("src/other/tool.gh")), "a .gh is a program now: a Grasshopper definition is taken");
  ok(ch.left.some((l) => l === "src/tool/huge.json: it is over 2 MB"), "a file over 2 MB is left out");
  eq("exactly three lines are left out", ch.left.length, 3);
  const noProgram = choose([{ path: "README.md", size: 1 }, { path: "img/a.png", size: 1 }]);
  eq("no program: nothing taken", noProgram.take.length, 0);
  ok(!noProgram.hasProgram, "no program: hasProgram is false");
  ok(choose([{ path: "x/ext.rbz", size: 1 }]).hasProgram, "a .rbz archive counts as a program");
  ok(choose([{ path: "x/run.py", size: 1 }]).hasProgram, "a .py file counts as a program");
  eq("a .dcl comes with a .lsp in its folder", choose([{ path: "d/a.lsp", size: 1 }, { path: "d/a.dcl", size: 1 }]).take.length, 2);
  eq("a .dcl alone is not taken", choose([{ path: "d/a.dcl", size: 1 }]).take.length, 0);
  eq("a .js beside a program is a companion", choose([{ path: "p/x.rb", size: 1 }, { path: "p/x.js", size: 1 }]).take.map((x) => x.path).sort(), ["p/x.js", "p/x.rb"]);
  ok(choose([{ path: "a/b.vlx", size: 1 }]).left[0]?.includes("compiled") ?? false, ".vlx is left as compiled");
  ok(choose([{ path: "a/b.rhp", size: 1 }]).left[0]?.includes("compiled") ?? false, ".rhp is left as compiled");
  ok(choose([{ path: "a/b.des", size: 1 }]).left[0]?.includes("encrypted") ?? false, ".des is left as encrypted");
  ok(choose([{ path: "a/b.cuix", size: 1 }]).left[0]?.includes("doesn't read") ?? false, ".cuix is planned: left with its reason");
  ok(choose([{ path: "a/x.rb", size: 2 * 1024 * 1024 }]).take.length === 1, "a file of exactly 2 MB is taken");
  ok(choose([{ path: "a/x.rb", size: 2 * 1024 * 1024 + 1 }]).take.length === 0, "a file one byte over 2 MB is left out");
  ok(choose([{ path: "a/__MACOSX/._x.rb", size: 1 }, { path: "a/.DS_Store", size: 1 }]).take.length === 0, "macOS junk is not taken");
  ok(choose([{ path: "a/x.rb", size: 1 }]).left.length === 0, "a clean program leaves nothing out");
  ok(choose([{ path: "img/logo.png", size: 1 }, { path: "a/x.rb", size: 1 }]).take.length === 1, "a picture in a folder without a program is not taken");
  ok(choose([{ path: "a/x.rb", size: 1 }]).take.length === 1 && choose([]).take.length === 0, "empty input takes nothing");
  const many = (await listFiles(src("Owner1", "many", SHA, ""), f)).files;
  let manyMsg = "";
  try { choose(many); } catch (e) { manyMsg = (e as Error).message; }
  ok(manyMsg.includes("more than 400") && manyMsg.includes("sub-folder"), "more than 400 files: an error that asks for a sub-folder");
  const bytes = (await listFiles(src("Owner1", "bytes", SHA, ""), f)).files;
  let bytesMsg = "";
  try { choose(bytes); } catch (e) { bytesMsg = (e as Error).message; }
  ok(bytesMsg.includes("more than 20 MB") && bytesMsg.includes("sub-folder"), "more than 20 MB: an error that asks for a sub-folder");
  eq("400 files exactly are allowed", choose(Array.from({ length: 400 }, (_, i) => ({ path: `d/f${i}.lsp`, size: 1 }))).take.length, 400);

  // ---------- pluginRoot: six layouts ----------
  eq("layout 1: loader beside its support folder", pluginRoot(["src/tool.rb", "src/tool/main.rb"]), "src");
  eq("layout 2: sample extension in a sample folder", pluginRoot(["sample/sample_extension.rb", "sample/sample_extension/main.rb", "sample/x.html"]), "sample");
  eq("layout 3: no support folder, shallowest then by name", pluginRoot(["a/b/c.rb", "a/c/d.rb"]), "a/b");
  eq("layout 4: a loader at the root with its support folder", pluginRoot(["loader.rb", "lib/x.rb", "loader/x.rb"]), "");
  eq("layout 5: no pair, so the shallowest .rb's folder", pluginRoot(["ext/main.rb", "ext/tools/main.rb"]), "ext");
  eq("layout 6: the paired folder wins over a shallower loose .rb", pluginRoot(["x/y/z.rb", "x/y/z/a.rb", "w.rb"]), "x/y");
  eq("no .rb file at all", pluginRoot(["only.txt"]), null);
  eq("a support folder of another name does not pair", pluginRoot(["a/t.rb", "b/t/x.rb"]), "a");

  // ---------- download ----------
  const log: string[] = [];
  const got = await download(src("Owner1", "tool-repo", SHA, "src/tool"), SHA, ["src/tool.rb", "src/tool/main.rb", "src/tool/broken.rb", "src/tool/ui.html"], fakeFetch(log));
  eq("download names Ruby files from the plug-in root", got.files.map((x) => x.name), ["tool.rb", "tool/main.rb", "tool/ui.html"]);
  eq("a file that fails is reported and the rest still come", got.failed, ["src/tool/broken.rb: the server answered HTTP 404"]);
  eq("the body of a downloaded file is the file", await bodyOf(got.files[1]!), "body:src/tool/main.rb");
  eq("each file is fetched from the CDN at the ref", log.filter((u) => u.startsWith("https://cdn.jsdelivr.net/")).length, 4);
  eq("CDN URL for a plain path", cdnFor(SHA, "src/tool/main.rb"), `https://cdn.jsdelivr.net/gh/Owner1/tool-repo@${SHA}/src/tool/main.rb`);
  const odd2 = ["Día_002/a b(1).lsp", "x+y&z'q.lsp", "100%.lsp", "a#b.lsp", "q?.lsp"];
  const log2: string[] = [];
  const gotOdd = await download(src("Owner1", "tool-repo", SHA, ""), SHA, odd2, fakeFetch(log2));
  eq("odd characters are percent-encoded per path segment", log2, [
    `https://cdn.jsdelivr.net/gh/Owner1/tool-repo@${SHA}/Día_002/a%20b(1).lsp`.replace("Día", "D%C3%ADa"),
    `https://cdn.jsdelivr.net/gh/Owner1/tool-repo@${SHA}/x%2By%26z'q.lsp`,
    `https://cdn.jsdelivr.net/gh/Owner1/tool-repo@${SHA}/100%25.lsp`,
    `https://cdn.jsdelivr.net/gh/Owner1/tool-repo@${SHA}/a%23b.lsp`,
    `https://cdn.jsdelivr.net/gh/Owner1/tool-repo@${SHA}/q%3F.lsp`,
  ]);
  eq("odd names come back intact", gotOdd.files.map((x) => x.name), odd2);
  const lisp = await download(src("Owner1", "lisp-repo", SHA, "Support/glue.lsp"), SHA, ["Support/glue.lsp"], fakeFetch());
  eq("a single LISP file is named by its own name", lisp.files.map((x) => x.name), ["glue.lsp"]);
  const folderLisp = await download(src("Owner1", "lisp-repo", SHA, "tools"), SHA, ["tools/a.lsp", "tools/dcl/b.dcl"], fakeFetch());
  eq("a LISP folder names files relative to the folder", folderLisp.files.map((x) => x.name), ["a.lsp", "dcl/b.dcl"]);
  let inFlight = 0;
  let peak = 0;
  let seen = 0;
  const slow: Fetch = async (url) => {
    inFlight++;
    peak = Math.max(peak, inFlight);
    await new Promise((r) => setTimeout(r, 2));
    inFlight--;
    seen++;
    return new Response(`b:${url}`);
  };
  const progress: number[] = [];
  const many20 = Array.from({ length: 20 }, (_, i) => `d/f${i}.lsp`);
  const got20 = await download(src("Owner1", "tool-repo", SHA, "d"), SHA, many20, slow, (done) => progress.push(done));
  eq("twenty files all arrive", got20.files.length, 20);
  ok(peak <= 6 && peak >= 2, `at most six downloads at a time (peak ${peak})`);
  eq("progress reports every file once", progress.length, 20);
  eq("progress ends at the total", progress[progress.length - 1], 20);
  eq("every file was requested", seen, 20);
  const thrown = await download(src("Owner1", "tool-repo", SHA, "d"), SHA, ["d/zz-throw.lsp", "d/ok.lsp"], fakeFetch());
  eq("a connection error on one file is reported", thrown.failed, ["d/zz-throw.lsp: the connection failed"]);
  eq("and the other file still arrives", thrown.files.map((x) => x.name), ["ok.lsp"]);

  // ---------- planGitHub and installFromGitHub ----------
  const plan = await planGitHub("https://github.com/Owner1/tool-repo/tree/" + SHA + "/src", fakeFetch());
  eq("plan keeps the ref it used", plan.ref, SHA);
  eq("plan lists the files it takes", plan.take.length, 8);
  eq("plan lists what is left out", plan.left.length, 3);
  await rejects("a repository with no plug-ins", () => planGitHub(`Owner1/docs-only@${SHA}`, fakeFetch()), "no plug-ins here that Rodeo runs");
  await rejects("an unparseable name", () => planGitHub("not a repo", fakeFetch()), "That isn't a GitHub repository");
  let installed: File[] = [];
  const result = await installFromGitHub(`Owner1/tool-repo/src@${SHA}`, {
    fetchFn: fakeFetch(),
    install: async (files) => {
      installed = [...files];
    },
  });
  eq("install hands the files over, named for the plug-in", installed.map((x) => x.name).sort(), ["other/tool.gh", "tool.rb", "tool/extra.js", "tool/icon.png", "tool/main.rb", "tool/ui.css", "tool/ui.html"]);
  eq("install reports the ref, what was left out and what failed", [result.ref, result.left.length, result.failed.length], [SHA, 3, 1]);
  await rejects("install with nothing to download", () => installFromGitHub(`Owner1/docs-only@${SHA}`, { fetchFn: fakeFetch(), install: async () => {} }), "no plug-ins here");

  // ---------- the starter list ----------
  eq("the list has 25 entries", LIBRARY.length, 25);
  eq("entry ids are unique", new Set(LIBRARY.map((e) => e.id)).size, LIBRARY.length);
  const licences = new Set(["MIT", "BSD-2-Clause", "BSD-3-Clause", "Apache-2.0", "ISC", "Unlicense", "0BSD"]);
  eq("every entry has an open licence", LIBRARY.every((e) => licences.has(e.licence)), true);
  eq("every entry names a full commit SHA", LIBRARY.every((e) => /^[0-9a-f]{40}$/.test(e.ref)), true);
  eq("every entry parses as a repository, with its ref", LIBRARY.every((e) => {
    const p = parseRepo(`${e.repo}/${e.path}@${e.ref}`);
    return p !== null && p.ref === e.ref && p.path === e.path;
  }), true);
  eq("program counts: 12 SketchUp, 12 AutoLISP, 1 Rhino", [
    LIBRARY.filter((e) => e.program === "sketchup").length,
    LIBRARY.filter((e) => e.program === "autolisp").length,
    LIBRARY.filter((e) => e.program === "rhino").length,
  ], [12, 12, 1]);
  eq("every entry has a one-line about and an adds line", LIBRARY.every((e) => e.about.length > 10 && e.adds.length > 3 && !e.about.includes("\n")), true);
  eq("every entry has an author", LIBRARY.every((e) => e.author.trim().length > 0), true);

  console.log(`github.check: ${passed} assertions passed`);
}

function cdnFor(ref: string, path: string): string {
  return `https://cdn.jsdelivr.net/gh/Owner1/tool-repo@${ref}/${path.split("/").map(encodeURIComponent).join("/")}`;
}

void main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
