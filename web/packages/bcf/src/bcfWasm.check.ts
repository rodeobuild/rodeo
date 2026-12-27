// Checks bcf.wasm (the Rust in ../rust) against read.ts: the same issues, or the same error, to the bit. Run from web/:
//   npx tsx packages/bcf/src/bcfWasm.check.ts </dev/null
// On zips made up here in the three layouts (2.0 with each component's own flags, 2.1 and 3.0 with Selection,
// Visibility and Coloring, comments, viewpoints, labels, references, documents, snippets, models in the zip and not,
// snapshots, lines and clipping planes, and every odd spelling and missing piece), the same zips cut short and with
// bytes changed, on the BCF samples (default: ~/Desktop/openvwx-scratch/version-samples/bcf), on large files, timed, and
// with no module, through the package's own entry points. A model's zip entry is compared by its bytes (a reader is a
// function). Set BCF_WASM_ROUNDS for more made-up zips (default 600).

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { differ, NO_WASM } from "@rodeo.build/format";
import { zipFiles } from "@rodeo.build/codecs";
import { readBcf as readBcfTs, type BcfFile } from "./read.ts";
import { bcf, readBcf, withZipReaders } from "./index.ts";
import { wasm } from "./wasm.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const bytes = readFileSync(new URL("../bcf.wasm", import.meta.url));
await wasm.use(bytes);
check(wasm.inUse(), `bcf.wasm starts (${bytes.length.toLocaleString("en")} bytes)`);

const enc = (s: string): Uint8Array => new TextEncoder().encode(s);

/**
 * A file with each model's reader replaced by its bytes, so two files compare to the bit. Bytes compare as plain
 * Uint8Arrays: read.ts inflates through codecs, which in Node hands back Buffers (Uint8Array subclasses) of the same bytes.
 */
const plain = (u: Uint8Array): Uint8Array => new Uint8Array(u);
function settled(file: BcfFile): unknown {
  return {
    ...file,
    topics: file.topics.map((t) => ({
      ...t,
      files: t.files.map((m) => (m.inZip ? { ...m, inZip: { path: m.inZip.path, bytes: plain(m.inZip.read()) } } : m)),
      documents: t.documents.map((d) => (d.file ? { ...d, file: { ...d.file, bytes: plain(d.file.bytes) } } : d)),
      viewpoints: t.viewpoints.map((v) => (v.snapshot ? { ...v, snapshot: { ...v.snapshot, bytes: plain(v.snapshot.bytes) } } : v)),
    })),
  };
}

let compared = 0;
let firstDiff = "";
const outcomes = new Map<string, number>();

/** read.ts's issues or error, and bcf.wasm's (a trap fails, rather than falling back). */
function compare(data: Uint8Array, name: string): void {
  const go = (impl: "ts" | "rust"): unknown => {
    try {
      const file = impl === "ts" ? readBcfTs(data, name) : withZipReaders(wasm.strict(0, [data, name]) as BcfFile, data);
      return { model: settled(file) };
    } catch (e) {
      if (e instanceof WebAssembly.RuntimeError) return { trap: e.message };
      return { error: (e as Error).message };
    }
  };
  const ts = go("ts");
  const rust = go("rust");
  compared++;
  const kind = (ts as { model?: unknown }).model !== undefined ? "a model" : String((ts as { error?: string }).error ?? "trap").replace(/[0-9]+/g, "N");
  outcomes.set(kind, (outcomes.get(kind) ?? 0) + 1);
  const d = differ(rust, ts);
  if (d && !firstDiff) firstDiff = `${d}\n     in ${name} (${data.length} bytes)`;
}

// ---- the check's own zips ------------------------------------------------------------------------------------------

function zip(files: Record<string, string | Uint8Array>, stored = false): Uint8Array {
  return zipFiles(Object.entries(files).map(([n, b]) => [n, typeof b === "string" ? enc(b) : b] as const), stored);
}

const V20 = `<?xml version="1.0"?><Markup><Topic Guid="t-20" TopicType="Issue" TopicStatus="Open"><Title>Wall</Title>
<ReferenceLink>https://example.test/a</ReferenceLink><Labels><Label>arch</Label></Labels><Index>3</Index>
<DocumentReferences><DocumentReference Guid="d1"><ReferencedDocument>spec.pdf</ReferencedDocument><Description>Spec</Description></DocumentReference></DocumentReferences>
<BimSnippet SnippetType="JSON" isExternal="false"><Reference>snip.json</Reference><ReferenceSchema>x</ReferenceSchema></BimSnippet></Topic>
<Comment Guid="c1"><Date>2026-01-01</Date><Author>a@b</Author><Comment>Looks   odd</Comment><Viewpoint Guid="v1"/><Status>Warning</Status></Comment>
<Comment Guid="c2"><Comment>reply</Comment><ReplyToComment Guid="c1"/><Topic Guid="t-20"/></Comment>
<Viewpoints Guid="v1"><Viewpoint>v1.bcfv</Viewpoint><Snapshot>s1.png</Snapshot><Index>1</Index></Viewpoints>
<Viewpoints Guid="v2"><Viewpoint>missing.bcfv</Viewpoint></Viewpoints>
<Viewpoints><Viewpoint>x.bcfv</Viewpoint></Viewpoints></Markup>`;
const V20_VIEW = `<?xml version="1.0"?><VisualizationInfo><PerspectiveCamera><CameraViewPoint><X>1</X><Y>2</Y><Z>3</Z></CameraViewPoint>
<CameraDirection><X>0</X><Y>1</Y><Z>0</Z></CameraDirection><CameraUpVector><X>0</X><Y>0</Y><Z>1</Z></CameraUpVector><FieldOfView>60</FieldOfView></PerspectiveCamera>
<Components><Component IfcGuid="g1" Selected="true" Visible="true" Color="FF00FF00"><OriginatingSystem>x</OriginatingSystem></Component>
<Component IfcGuid="g2" Visible="false" Color="FF00FF00"/><Component IfcGuid="g3" Selected="TRUE" Visible="1" Color="FFFF0000"/></Components>
<Lines><Line><StartPoint><X>0</X><Y>0</Y><Z>0</Z></StartPoint><EndPoint><X>1</X><Y>1</Y><Z>1</Z></EndPoint></Line></Lines>
<ClippingPlanes><ClippingPlane><Location><X>5</X><Y>0</Y><Z>0</Z></Location><Direction><X>1</X><Y>0</Y><Z>0</Z></Direction></ClippingPlane></ClippingPlanes></VisualizationInfo>`;
const V21 = `<?xml version="1.0"?><Markup><Header><File IfcProject="p1" isExternal="false"><Filename>m.ifc</Filename><Reference>../m.ifc</Reference></File>
<File isExternal="true"><Filename>o.ifc</Filename><Reference>https://example.test/o.ifc</Reference></File></Header>
<Topic Guid="t-21" TopicType="Clash" TopicStatus="Closed" Index="2"><Title>Beam</Title><Priority>High</Priority><Labels>a</Labels><Labels>b</Labels>
<RelatedTopic Guid="t-20"/><DocumentReference Guid="d2"><Url>https://example.test/d</Url><Description>D</Description></DocumentReference>
<BimSnippet SnippetType="IFC2X3" isExternal="true"><Reference>https://example.test/s.ifc</Reference></BimSnippet></Topic>
<Viewpoints Guid="v3"><Viewpoint>v3.bcfv</Viewpoint></Viewpoints></Markup>`;
const V21_VIEW = `<?xml version="1.0"?><VisualizationInfo><OrthogonalCamera><CameraViewPoint><X>0</X><Y>0</Y><Z>9</Z></CameraViewPoint>
<CameraDirection><X>0</X><Y>0</Y><Z>-1</Z></CameraDirection><CameraUpVector><X>0</X><Y>1</Y><Z>0</Z></CameraUpVector><ViewToWorldScale>4</ViewToWorldScale></OrthogonalCamera>
<Components><Selection><Component IfcGuid="s1"/><Component IfcGuid="s2"/></Selection><Visibility DefaultVisibility="false"><Exceptions><Component IfcGuid="e1"/></Exceptions></Visibility>
<Coloring><Color Color="FF0000FF"><Component IfcGuid="c1"/><Component IfcGuid="c2"/></Color><Color Color="FF00FF00"><Components><Component IfcGuid="c3"/></Components></Color></Coloring></Components></VisualizationInfo>`;
const V30 = `<?xml version="1.0"?><Markup><Topic Guid="t-30" TopicType="Issue" TopicStatus="Open"><Title>Door</Title>
<Labels><Label>a</Label><Label>b</Label></Labels><ReferenceLinks><ReferenceLink>http://example.test/r</ReferenceLink></ReferenceLinks>
<Comments><Comment Guid="c30"><Date>2026-02-02</Date><Comment>hi</Comment><Viewpoint Guid="v30"/></Comment></Comments>
<Viewpoints><ViewPoint Guid="v30"><Viewpoint>v30.bcfv</Viewpoint><Snapshot>s30.png</Snapshot></ViewPoint></Viewpoints>
<DocumentReferences><DocumentReference Guid="dd1"><DocumentGuid>docA.pdf</DocumentGuid></DocumentReference>
<DocumentReference Guid="dd2"><Url>https://example.test/u</Url></DocumentReference></DocumentReferences>
<RelatedTopics><RelatedTopic Guid="t-21"/></RelatedTopics></Topic></Markup>`;
const V30_VIEW = V21_VIEW.replace("<OrthogonalCamera>", "<PerspectiveCamera>").replace("</OrthogonalCamera>", "</PerspectiveCamera>");
const DOCS = `<?xml version="1.0"?><Documents><Document Guid="docA.pdf"><Filename>a.pdf</Filename><Description>A doc</Description></Document></Documents>`;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);

/** Text as UTF-16 with a little-endian byte order mark, and as Latin-1 bytes. */
const utf16Bytes = (t: string): Uint8Array => {
  const out = new Uint8Array(2 + t.length * 2);
  out.set([0xff, 0xfe]);
  for (let i = 0; i < t.length; i++) out.set([t.charCodeAt(i) & 0xff, t.charCodeAt(i) >> 8], 2 + i * 2);
  return out;
};
const latin1Bytes = (t: string): Uint8Array => Uint8Array.from(t, (c) => c.charCodeAt(0) & 0xff);
const handmade: [Uint8Array, string][] = [
  [zip({ "bcf.version": `<Version VersionId="2.0"/>`, "t20/markup.bcf": V20, "t20/Viewpoint_v1.bcfv": V20_VIEW, "t20/s1.png": PNG, "t20/x.bcfv": V20_VIEW, "project.bcfp": `<ProjectExtension><Project ProjectId="pp"><Name>Hall</Name></Project></ProjectExtension>` }), "v20.bcfzip"],
  [zip({ "bcf.version": `<Version><DetailedVersion>2.1</DetailedVersion></Version>`, "t21/markup.bcf": V21, "t21/v3.bcfv": V21_VIEW, "m.ifc": "ISO-10303-21;", "x/m.ifc": "" }, true), "v21.bcf"],
  [zip({ "bcf.version": `<Version VersionId="3.0"/>`, "documents.xml": DOCS, "docA.pdf": "pdf", "documents/docA.pdf": "PDFDATA", "T30/markup.bcf": V30, "T30/v30.bcfv": V30_VIEW, "T30/s30.png": PNG, "t-21/markup.bcf": V21 }), "v30.bcfzip"],
  [zip({ "bcf.version": `<Version VersionId="4.0"/>`, "a/markup.bcf": V30, "b/markup.bcf": "<Nope/>", "c/markup.bcf": "<Markup><Other/></Markup>", "d/markup.bcf": "<Markup/>", "e/markup.bcf": "<Markup><Topic/></Markup>", "f/markup.bcf": "<<" }), "mixed.bcf"],
  [zip({ "a/markup.bcf": V20, "a/v1.bcfv": "<NotView/>", "a/ALL.BCFV": "not xml <<", "bcf.version": "<<bad" }), "badviews.bcf"],
  // markup in UTF-16 (a byte order mark) and in ISO-8859-1 (declared so): both read the same to the bit
  [zip({ "bcf.version": `<Version VersionId="2.1"/>`, "t/markup.bcf": utf16Bytes(V21.replace("<Title>", "<Title>Caf\u00e9 ")) }), "utf16.bcf"],
  [zip({ "bcf.version": `<Version VersionId="2.1"/>`, "t/markup.bcf": latin1Bytes(V21.replace('<?xml version="1.0"?>', '<?xml version="1.0" encoding="ISO-8859-1"?>').replace("<Title>", "<Title>Caf\u00e9 ")) }), "latin1.bcf"],
  [zip({ "a/markup.bcf": V21, "a/v3.bcfv": V21_VIEW.replace("<CameraUpVector><X>0</X><Y>1</Y><Z>0</Z></CameraUpVector>", "") }), "nocamera.bcf"],
  [zip({ "project.bcfp": "<x/>", "readme.txt": "hi", "lonely.bcfv": "<VisualizationInfo/>", "Thing": "x", ".hidden": "h", "markup.BCF": V20 }), "extras.bcfzip"],
  [enc("<xml/>"), "plain.bcf"],
  [new Uint8Array(0), "empty.bcf"],
  [zip({ "bcf.version": "<V/>", "project.bcfp": "<Project/>" }), "nomarkup.bcf"],
];
for (const [data, name] of handmade) compare(data, name);
check(!firstDiff, `${handmade.length} hand-written zips (each layout, errors, odd names) read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- zips made up here ----------------------------------------------------------------------------------------------

let seed = 987;
const rand = (): number => (seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296;
const int = (n: number): number => Math.floor(rand() * n);
const pick = <T>(a: readonly T[]): T => a[int(a.length)]!;
const chance = (p: number): boolean => rand() < p;
const NUMS = ["0", "1", "-2.5", "1e3", "NaN", "abc", "1,5", "", " 7 ", "Infinity", "-0"];
const num = (): string => (chance(0.93) ? (rand() * 20 - 10).toFixed(3) : pick(NUMS));
const guid = (): string => Array.from({ length: 22 }, () => pick([..."0123456789abcdefABCDEF"])).join("");
const vec = (tag: string): string =>
  `<${tag}>${chance(0.95) ? `<X>${num()}</X>` : ""}<Y>${num()}</Y>${chance(0.95) ? `<Z>${num()}</Z>` : ""}</${tag}>`;
type Ver = "2.0" | "2.1" | "3.0";

function components(ver: Ver, ids: string[]): string {
  if (ver === "2.0") {
    if (!chance(0.9)) return "";
    return `<Components>${ids
      .map(
        (id) =>
          `<Component IfcGuid="${chance(0.97) ? id : ""}"${pick(["", ' Selected="true"', ' Selected="false"', ' Selected="TRUE"', ' Selected="x"'])}${pick(["", ' Visible="true"', ' Visible="false"', ' Visible="1"', ' Visible="zz"'])}${pick(["", ' Color="FFFF0000"', ' Color="FF00FF00"', ' Color=""'])}>${chance(0.2) ? "<OriginatingSystem>x</OriginatingSystem>" : ""}${chance(0.1) ? "<AuthoringToolId>a</AuthoringToolId>" : ""}</Component>`,
      )
      .join("")}</Components>`;
  }
  const sel = chance(0.6) ? `<Selection>${ids.map((id) => `<Component IfcGuid="${id}"/>`).join("")}</Selection>` : "";
  const vis = chance(0.6) ? `<Visibility DefaultVisibility="${pick(["true", "false", "x", "FALSE"])}"><Exceptions>${ids.map((id) => `<Component IfcGuid="${id}"/>`).join("")}</Exceptions></Visibility>` : "";
  const colors = Array.from({ length: int(3) }, () => {
    const inner = ids.map((id) => `<Component IfcGuid="${id}"/>`).join("");
    return `<Color Color="${pick(["FFFF0000", "FF00FF00", "00FF00", "x"])}">${ver === "3.0" && chance(0.5) ? `<Components>${inner}</Components>` : inner}</Color>`;
  }).join("");
  const col = chance(0.6) ? `<Coloring>${colors}</Coloring>` : "";
  return chance(0.92) ? `<Components>${sel}${vis}${col}</Components>` : "";
}

function bcfv(ver: Ver, ids: string[]): string {
  const cam = pick(["PerspectiveCamera", "OrthogonalCamera", "PerspectiveCamera", "Camera"]);
  const body = `${vec("CameraViewPoint")}${vec("CameraDirection")}${chance(0.95) ? vec("CameraUpVector") : ""}${chance(0.6) ? `<FieldOfView>${num()}</FieldOfView>` : ""}${chance(0.4) ? `<ViewToWorldScale>${num()}</ViewToWorldScale>` : ""}${chance(0.5) ? `<AspectRatio>${pick(["1.5", "0", "x", "2"])}</AspectRatio>` : ""}`;
  const camera = chance(0.9) ? `<${cam}>${body}</${cam}>` : "";
  const lines = chance(0.4) ? `<Lines>${Array.from({ length: int(3) }, () => `<Line>${vec("StartPoint")}${vec("EndPoint")}</Line>`).join("")}</Lines>` : "";
  const planes = chance(0.4) ? `<ClippingPlanes>${Array.from({ length: int(3) }, () => `<ClippingPlane>${vec("Location")}${vec("Direction")}</ClippingPlane>`).join("")}</ClippingPlanes>` : "";
  const bitmap = chance(0.2) ? `<Bitmaps><Bitmap><Format>png</Format></Bitmap></Bitmaps>` : "";
  return `<?xml version="1.0"?><VisualizationInfo Guid="${guid()}">${camera}${components(ver, ids)}${lines}${planes}${bitmap}</VisualizationInfo>`;
}

/** Makes one topic's markup, with viewpoints (their .bcfv and snapshot named) and the odd piece. */
function markup(ver: Ver, tg: string, vps: { guid: string; file: string; snap: string }[], ids: string[]): string {
  const refs = vps.map((v) => `<Viewpoint>${v.file}</Viewpoint><Snapshot>${v.snap}</Snapshot>`);
  const header = chance(0.7) ? `<Header>${chance(0.8) ? `<File IfcProject="${guid()}" isExternal="${pick(["false", "true", "", "x"])}"><Filename>m.ifc</Filename><Date>2026-03-03</Date><Reference>${pick(["../m.ifc", "m.ifc", "https://example.test/m.ifc", "sub/../m.ifc", "./m.ifc", "missing.ifc", "M.IFC"])}</Reference></File>` : ""}</Header>` : "";
  const topicBits = [
    `<Title>${pick(["Wall", "Door & window", "", "  spaced  ", "日本"])}</Title>`,
    chance(0.7) ? `<Priority>${pick(["High", "Low", ""])}</Priority>` : "",
    chance(0.6) ? `<CreationDate>${pick(["2026-01-01T00:00:00", "x"])}</CreationDate>` : "",
    chance(0.5) ? `<CreationAuthor>${pick(["a", ""])}</CreationAuthor>` : "",
    chance(0.4) ? `<AssignedTo>b</AssignedTo><DueDate>2026-05-05</DueDate>` : "",
    chance(0.5) ? `<Description>${pick(["desc", ""])}</Description>` : "",
    chance(0.4) ? `<Stage>s1</Stage><ModifiedAuthor>m</ModifiedAuthor>` : "",
    chance(0.5) ? `<Index>${pick(["1", "2.5", "x", ""])}</Index>` : "",
    chance(0.4) ? `<BimSnippet SnippetType="${pick(["JSON", "IFC2X3", ""])}" isExternal="${pick(["true", "false", "x"])}"><Reference>${pick(["snip.json", "https://example.test/s", "sub/snip.json", "none.json"])}</Reference><ReferenceSchema>sch</ReferenceSchema></BimSnippet>` : "",
    chance(0.2) ? `<ServerAssignedId>x</ServerAssignedId>` : "",
  ];
  const labels = chance(0.6) ? (ver === "3.0" ? `<Labels>${["a", "b", " ", ""].filter(() => chance(0.6)).map((l) => `<Label>${l}</Label>`).join("")}</Labels>` : `<Labels>a</Labels><Labels>${pick(["b", "", " c "])}</Labels>`) : "";
  const links = chance(0.5) ? (ver === "3.0" ? `<ReferenceLinks><ReferenceLink>${pick(["https://e.test", "", "x"])}</ReferenceLink></ReferenceLinks>` : `<ReferenceLink>https://e.test/2</ReferenceLink>`) : "";
  const docs = chance(0.6)
    ? `<DocumentReferences>${[
        `<DocumentReference Guid="${guid()}"><Url>${pick(["https://e.test/doc", "d.pdf"])}</Url><Description>${pick(["D", ""])}</Description></DocumentReference>`,
        `<DocumentReference Guid="${guid()}"><ReferencedDocument>${pick(["spec.pdf", "../spec.pdf", "https://e.test/x.pdf", "missing.pdf", "docs/notes.txt"])}</ReferencedDocument><Description>S</Description></DocumentReference>`,
        `<DocumentReference Guid="${guid()}" isExternal="${pick(["true", "false"])}"><DocumentGuid>${pick(["docA.pdf", "dd.pdf", "none"])}</DocumentGuid></DocumentReference>`,
        `<DocumentReference><Url>${pick(["x", "y"])}</Url></DocumentReference>`,
      ]
        .filter(() => chance(0.6))
        .join("")}</DocumentReferences>`
    : "";
  const related = chance(0.5) ? `<RelatedTopics><RelatedTopic Guid="${guid()}"/></RelatedTopics>` : "";
  const commentBits = Array.from({ length: int(3) }, () => {
    const c = `<Comment Guid="${guid()}"><Date>2026-04-0${1 + int(9)}</Date>${chance(0.7) ? `<Author>${pick(["a@b", "c"])}</Author>` : ""}<Comment>${pick(["hi", "two  words", "", "&amp; &lt;"])}</Comment>${chance(0.5) ? `<Viewpoint Guid="${vps[0]?.guid ?? "none"}"/>` : ""}${chance(0.3) ? `<ModifiedDate>2026-04-10</ModifiedDate><ModifiedAuthor>x</ModifiedAuthor>` : ""}${chance(0.3) ? `<Status>${pick(["Error", "Info", "Warning"])}</Status><VerbalStatus>y</VerbalStatus>` : ""}${chance(0.2) ? `<ReplyToComment Guid="${guid()}"/>` : ""}<Topic Guid="${tg}"/></Comment>`;
    return c;
  });
  let commentsAt: string;
  let viewpointsAt: string;
  const viewpointXml = vps.map((v) => `<Viewpoints Guid="${v.guid}">${refs.join("")}<Index>${int(4)}</Index></Viewpoints>`).join("");
  if (ver === "3.0") {
    commentsAt = commentBits.length ? `<Comments>${commentBits.join("")}</Comments>` : "";
    viewpointsAt = vps.length ? `<Viewpoints>${vps.map((v) => `<ViewPoint Guid="${v.guid}"><Viewpoint>${v.file}</Viewpoint><Snapshot>${v.snap}</Snapshot></ViewPoint>`).join("")}</Viewpoints>` : "";
    return `<?xml version="1.0"?><Markup>${header}<Topic Guid="${tg}" TopicType="${pick(["Issue", "Clash", ""])}" TopicStatus="${pick(["Open", "Closed", ""])}">${topicBits.join("")}${labels}${links}${docs}${related}${commentsAt}${viewpointsAt}</Topic></Markup>`;
  }
  commentsAt = commentBits.join("");
  viewpointsAt = viewpointXml;
  void ids;
  return `<?xml version="1.0"?><Markup>${header}<Topic Guid="${tg}" TopicType="${pick(["Issue", "Clash", ""])}" TopicStatus="${pick(["Open", "Closed", ""])}">${topicBits.join("")}${labels}${links}${docs}${related}</Topic>${commentsAt}${viewpointsAt}</Markup>`;
}

/** A made-up zip of one version: its root files, topics in folders (some at the root), models and extras. */
function madeUpZip(ver: Ver): Uint8Array {
  const files: [string, Uint8Array][] = [];
  if (chance(0.85)) files.push(["bcf.version", enc(pick([`<Version VersionId="${ver}"/>`, `<Version><DetailedVersion>${ver}</DetailedVersion></Version>`, `<Version VersionId="${pick(["1.0", "9.9", ""])}"/>`]))]);
  if (chance(0.6)) files.push(["project.bcfp", enc(`<ProjectExtension><Project ProjectId="${guid()}">${chance(0.7) ? `<Name>${pick(["Hall", ""])}</Name>` : ""}</Project></ProjectExtension>`)]);
  if (chance(0.3)) files.push(["extensions.xml", enc("<Extensions/>")]);
  if (ver === "3.0" && chance(0.6)) {
    files.push(["documents.xml", enc(`<Documents>${chance(0.8) ? `<Document Guid="docA.pdf"><Filename>a.pdf</Filename><Description>A doc</Description></Document>` : ""}<Document Guid="${pick(["dd.pdf", "NONE"])}"/></Documents>`)]);
    files.push(["documents/docA.pdf", enc("PDF!")]);
  }
  const topics = 1 + int(3);
  for (let t = 0; t < topics; t++) {
    const folder = pick([`T${t}`, `T${t}`, `Topic/${t}`, "", `sub/T${t}`]);
    const prefix = folder ? `${folder}/` : "";
    const tg = guid();
    const ids = Array.from({ length: int(5) }, () => guid());
    const vps = Array.from({ length: int(3) }, (_, k) => ({ guid: `v${t}${k}`, file: `v${t}${k}.bcfv`, snap: `s${t}${k}.png` }));
    let mk = markup(ver, tg, vps, ids);
    if (chance(0.15)) mk = damagedText(mk);
    files.push([`${prefix}markup.bcf`, enc(mk)]);
    for (const v of vps) {
      if (chance(0.85)) files.push([`${prefix}${chance(0.9) ? v.file : v.file.toUpperCase()}`, enc(chance(0.1) ? damagedText(bcfv(ver, ids)) : bcfv(ver, ids))]);
      if (chance(0.7)) files.push([`${prefix}${v.snap}`, PNG]);
    }
    if (chance(0.3)) files.push([`${prefix}m.ifc`, enc("ISO-10303-21;")]);
    if (chance(0.2)) files.push([`${prefix}notes.bin`, new Uint8Array([0, 1, 2])]);
  }
  if (chance(0.3)) files.push(["m.ifc", enc("ISO-10303-21;")]);
  if (chance(0.2)) files.push(["spec.pdf", enc("PDF")]);
  if (chance(0.1)) files.push(["sub/x.bcfv", enc(bcfv(ver, []))]);
  if (chance(0.1)) files.push(["docs/notes.txt", enc("hi")]);
  return zipFiles(files, chance(0.5));
}

/** Text with a few characters changed or a tag cut, so it reads as a damaged file. */
function damagedText(text: string): string {
  const r = rand();
  if (r < 0.3) return text.slice(0, int(text.length));
  if (r < 0.5) return text.replace(/<\/[A-Za-z]+>/, "");
  if (r < 0.7) return text.replace(/[0-9]/, pick(["", "x", "-", ",", "."]));
  if (r < 0.85) return text.replace(/ (\w+)=/, " $1=\"\" $1=");
  return text.replace(/<Topic /, "<topic ");
}

/** A zip cut short, or with a byte changed (in its data, so it may not inflate). */
function damagedZip(z: Uint8Array): Uint8Array {
  if (chance(0.5)) return z.slice(0, int(z.length));
  const out = z.slice();
  for (let k = 1 + int(4); k > 0; k--) out[int(out.length)] = int(256);
  return out;
}

const rounds = Number(process.env.BCF_WASM_ROUNDS ?? 600);
for (let k = 0; k < rounds; k++) {
  const ver = pick<Ver>(["2.0", "2.1", "3.0"]);
  const z = madeUpZip(ver);
  compare(z, `made-${k}.bcfzip`);
  compare(damagedZip(z), `damaged-${k}.bcfzip`);
}
check(!firstDiff, `${rounds.toLocaleString("en")} made-up zips, whole and damaged, read the same${firstDiff ? `: ${firstDiff}` : ""}`);
firstDiff = "";

// ---- samples -------------------------------------------------------------------------------------------------------

const sampleRoot = process.env.BCF_SAMPLES ?? `${process.env.HOME}/Desktop/openvwx-scratch/version-samples/bcf`;
let sampleCount = 0;
if (statSync(sampleRoot, { throwIfNoEntry: false })?.isDirectory()) {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const p = join(dir, n);
      return statSync(p).isDirectory() ? walk(p) : [p];
    });
  for (const path of walk(sampleRoot)) {
    if (!/\.(bcf|bcfzip)$/i.test(path)) continue;
    compare(readFileSync(path), path.slice(sampleRoot.length + 1));
    sampleCount++;
  }
  check(!firstDiff, `${sampleCount} BCF samples read the same${firstDiff ? `: ${firstDiff}` : ""}`);
  firstDiff = "";
} else console.log("no BCF sample folder; samples not compared");

// ---- large files, timed (each run alone) ------------------------------------------------------------------------------

{
  // one Selection of 200,000 components (a list too long for a spread argument), and 60,000 components of one colour (2.0)
  const big21 = zip({
    "bcf.version": `<Version VersionId="2.1"/>`,
    "t/markup.bcf": `<Markup><Topic Guid="big"><Title>Big</Title></Topic><Viewpoints Guid="v"><Viewpoint>v.bcfv</Viewpoint></Viewpoints></Markup>`,
    "t/v.bcfv": `<VisualizationInfo><PerspectiveCamera><CameraViewPoint><X>0</X><Y>0</Y><Z>0</Z></CameraViewPoint><CameraDirection><X>0</X><Y>0</Y><Z>-1</Z></CameraDirection><CameraUpVector><X>0</X><Y>1</Y><Z>0</Z></CameraUpVector></PerspectiveCamera><Components><Selection>${Array.from({ length: 200000 }, (_, i) => `<Component IfcGuid="g${i}"/>`).join("")}</Selection></Components></VisualizationInfo>`,
  });
  const big20 = zip({
    "bcf.version": `<Version VersionId="2.0"/>`,
    "t/markup.bcf": `<Markup><Topic Guid="big2"><Title>Big2</Title></Topic><Viewpoints Guid="v"><Viewpoint>v.bcfv</Viewpoint></Viewpoints></Markup>`,
    "t/v.bcfv": `<VisualizationInfo><Components>${Array.from({ length: 60000 }, (_, i) => `<Component IfcGuid="h${i}" Visible="${i % 7 ? "true" : "false"}" Color="FF0000${(i % 3).toString(16).padStart(2, "0").toUpperCase()}"/>`).join("")}</Components></VisualizationInfo>`,
  });
  for (const [name, data] of [
    ["big 2.1 selection", big21],
    ["big 2.0 colours", big20],
  ] as const) {
    let t = performance.now();
    const ts = settled(readBcfTs(data, name));
    const tsMs = performance.now() - t;
    t = performance.now();
    const rust = settled(withZipReaders(wasm.strict(0, [data, name]) as BcfFile, data));
    const rustMs = performance.now() - t;
    check(differ(rust, ts) === "", `${name} (${(data.length / 1e6).toFixed(1)} MB) reads the same: TypeScript ${tsMs.toFixed(0)} ms, bcf.wasm ${rustMs.toFixed(0)} ms`);
  }
}

// ---- routing -------------------------------------------------------------------------------------------------------

const ROUTE = handmade[1]![0];
await wasm.use(null);
check(wasm.call(0, [ROUTE, "x"]) === NO_WASM, "with no module, the wasm slot gives NO_WASM");
check(differ(settled(readBcf(ROUTE, "v21.bcf")), settled(readBcfTs(ROUTE, "v21.bcf"))) === "", "with no module, readBcf is read.ts's");
check(differ(settled(bcf.read!(ROUTE, { name: "v21.bcf" } as never) as BcfFile), settled(readBcfTs(ROUTE, "v21.bcf"))) === "", "with no module, the format's reader is read.ts's");
await wasm.use(bytes);
check(differ(settled(readBcf(ROUTE, "v21.bcf")), settled(readBcfTs(ROUTE, "v21.bcf"))) === "", "with the module, readBcf gives read.ts's issues");
check(differ(settled(bcf.read!(ROUTE, { name: "v21.bcf" } as never) as BcfFile), settled(readBcfTs(ROUTE, "v21.bcf"))) === "", "with the module, the format's reader gives read.ts's issues");

console.log(`\n${compared.toLocaleString("en")} inputs compared`);
console.log([...outcomes].map(([k, v]) => `  ${v.toLocaleString("en")} ${k}`).join("\n"));
console.log(failures ? `${failures} FAILED` : "all passed");
process.exit(failures ? 1 : 0);
