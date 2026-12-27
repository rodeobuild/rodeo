// Checks the BCF writer under Node: a model with two topics (one with a comment reply, two viewpoints, one with a
// perspective camera, its selection, visibility, colouring, a line, a clipping plane and a snapshot; one with an
// orthogonal camera), written as BCF 2.1 and as 3.0, and read back with the reader. Each field the model holds must come
// back as it went in, and the reader must find nothing it did not use. Run from web/:
//   npx tsx packages/bcf/src/bcfWrite.check.ts

import { unzip } from "@rodeo.build/codecs";
import { readBcf, type BcfFile, type BcfTopic } from "./read.ts";
import { writeBcf, type BcfWriteVersion } from "./write.ts";
import { bcf } from "./index.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-9;
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

const TOPIC_A = "bee19eb8-3ec0-4e0d-90df-52afc806beaf";
const TOPIC_B = "5019d939-62a4-45d9-b205-fab602c98fe8";
const VIEW_1 = "064ad3a0-f778-4b7a-b928-614ab5e27d90";
const VIEW_2 = "1b3f474c-f8c3-4e5e-be88-8a0ec919eb32";
const COMMENT_1 = "be7e5ead-6d29-48b1-a634-2a7bdcf11df1";
const COMMENT_2 = "aa000000-0000-4000-8000-000000000002";
const PNG = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 255, 0, 128, 7, 42]);

const model: BcfFile = {
  version: "2.1",
  project: { id: "de894a86-3a08-4ea0-b2d1-6c222b5602d1", name: "Check & write" },
  skipped: {},
  topics: [
    {
      guid: TOPIC_A,
      title: "Wall <north> & 'east' \"x\"",
      type: "Issue",
      status: "Open",
      priority: "High",
      labels: ["Architects", "Engineers & co"],
      creationDate: "2021-02-17T09:08:17Z",
      creationAuthor: "Architect@example.com",
      modifiedDate: "2021-02-18T09:00:00Z",
      modifiedAuthor: "Engineer@example.com",
      assignedTo: "Engineer@example.com",
      dueDate: "2021-03-01T00:00:00Z",
      description: "Check the wall & the <door>",
      stage: "Coordination",
      referenceLinks: ["https://example.com/a?b=1&c=2"],
      relatedTopics: [TOPIC_B],
      comments: [
        { guid: COMMENT_1, date: "2021-02-17T09:10:00Z", author: "Architect@example.com", text: "Look here: a < b", viewpointGuid: VIEW_1 },
        { guid: COMMENT_2, date: "2021-02-17T10:00:00Z", author: "Engineer@example.com", text: "Seen", replyTo: COMMENT_1 },
      ],
      viewpoints: [
        {
          guid: VIEW_1,
          camera: { kind: "perspective", position: [1.5, -2.25, 3], direction: [0.6, 0.8, 0], up: [0, 0, 1], fieldOfView: 60, aspectRatio: 1.5 },
          selected: ["0Gl71cVurFn8bxAOox6M4X"],
          visibility: { defaultVisible: false, exceptions: ["1bbI761TbBCOoIa5Kt6PXt"] },
          colorings: [{ color: "FF0000", guids: ["0Gl71cVurFn8bxAOox6M4X"] }],
          lines: [[[0, 0, 0], [1, 1, 1]]],
          clippingPlanes: [{ location: [1, 2, 3], direction: [0, 0, 1] }],
          snapshot: { name: "snap.png", bytes: PNG },
        },
        { guid: VIEW_2, camera: { kind: "orthogonal", position: [10, 0, 5], direction: [0, -1, 0], up: [0, 0, 1], viewToWorldScale: 25 }, selected: [], colorings: [], lines: [], clippingPlanes: [] },
      ],
      files: [{ isExternal: true, filename: "model.ifc", date: "2021-01-04T09:37:45Z", reference: "model.ifc", ifcProject: "2SugUv4EX5LAhcVpDp2dUH" }],
      documents: [],
    } as unknown as BcfTopic,
    {
      guid: TOPIC_B,
      title: "Second",
      type: "Info",
      status: "Closed",
      labels: [],
      referenceLinks: [],
      comments: [{ guid: COMMENT_2 + "0", text: "Only a comment" }],
      viewpoints: [],
      files: [],
      documents: [],
      relatedTopics: [],
    } as unknown as BcfTopic,
  ],
};

for (const version of ["2.1", "3.0"] as BcfWriteVersion[]) {
  const bytes = writeBcf(model, version);
  const back = readBcf(bytes, `check-${version}.bcfzip`);
  const [a, b] = back.topics;
  check(back.version === version, `${version}: the version is ${version} (${back.version})`);
  check(same(back.project, model.project), `${version}: the project's id and name come back`);
  check(back.topics.length === 2 && a?.guid === TOPIC_A && b?.guid === TOPIC_B, `${version}: two topics in order`);
  check(a?.title === model.topics[0].title && a?.type === "Issue" && a?.status === "Open" && a?.priority === "High", `${version}: title (with markup characters), type, status and priority`);
  check(same(a?.labels, ["Architects", "Engineers & co"]), `${version}: labels`);
  check(same(a?.referenceLinks, ["https://example.com/a?b=1&c=2"]) && same(a?.relatedTopics, [TOPIC_B]), `${version}: reference link and related topic`);
  check(a?.description === "Check the wall & the <door>" && a?.stage === "Coordination" && a?.assignedTo === "Engineer@example.com", `${version}: description, stage and assignee`);
  check(a?.creationAuthor === "Architect@example.com" && a?.modifiedAuthor === "Engineer@example.com" && a?.dueDate === "2021-03-01T00:00:00Z", `${version}: authors and due date`);
  check(a?.files.length === 1 && a.files[0].filename === "model.ifc" && a.files[0].ifcProject === "2SugUv4EX5LAhcVpDp2dUH" && a.files[0].isExternal, `${version}: the model the topic was raised on`);
  check(a?.comments.length === 2 && a.comments[0].text === "Look here: a < b" && a.comments[0].viewpointGuid === VIEW_1, `${version}: comments with their text and viewpoint`);
  check(a?.comments[1]?.author === "Engineer@example.com" && a.comments[1].replyTo === undefined, `${version}: the second comment, without 2.0's reply link`);
  check(b?.comments.length === 1 && b.comments[0].text === "Only a comment" && b.type === "Info" && b.status === "Closed", `${version}: a topic with one comment and no viewpoint`);
  check(a?.viewpoints.length === 2, `${version}: two viewpoints on the first topic (${a?.viewpoints.length})`);
  const v1 = a?.viewpoints[0];
  const cam = v1?.camera;
  check(v1?.guid === VIEW_1 && cam?.kind === "perspective" && same(cam.position, [1.5, -2.25, 3]) && same(cam.direction, [0.6, 0.8, 0]) && same(cam.up, [0, 0, 1]), `${version}: perspective camera position, direction and up`);
  check(cam?.fieldOfView === 60 && cam?.aspectRatio === (version === "3.0" ? 1.5 : undefined), `${version}: field of view, and 3.0's aspect ratio`);
  check(same(v1?.selected, ["0Gl71cVurFn8bxAOox6M4X"]) && v1?.visibility?.defaultVisible === false && same(v1?.visibility?.exceptions, ["1bbI761TbBCOoIa5Kt6PXt"]), `${version}: selection and visibility`);
  check(same(v1?.colorings, [{ color: "FF0000", guids: ["0Gl71cVurFn8bxAOox6M4X"] }]), `${version}: colouring`);
  check(same(v1?.lines, [[[0, 0, 0], [1, 1, 1]]]) && same(v1?.clippingPlanes, [{ location: [1, 2, 3], direction: [0, 0, 1] }]), `${version}: a line and a clipping plane`);
  check(v1?.snapshot?.name === "snap.png" && v1.snapshot.bytes.length === PNG.length && v1.snapshot.bytes.every((x, i) => x === PNG[i]), `${version}: the snapshot's bytes`);
  const v2 = a?.viewpoints[1];
  check(v2?.camera?.kind === "orthogonal" && v2.camera.viewToWorldScale === 25 && same(v2.camera.position, [10, 0, 5]), `${version}: orthogonal camera and its scale`);
  check(back.warnings === undefined || back.warnings.length === 0, `${version}: no warnings (${(back.warnings ?? []).join("; ")})`);
  const unread = version === "3.0" ? '{"extensions.xml":1}' : "{}";
  check(JSON.stringify(back.skipped) === unread, `${version}: nothing skipped but 3.0's lists (${JSON.stringify(back.skipped)})`);
  check(near(v1?.camera?.position[1] ?? 0, -2.25), `${version}: a camera's numbers come back as they went in`);
}

{
  // the order and the parts buildingSMART's schemas ask for (every sample was held against them once, with xmllint)
  const bare = { ...model, topics: [{ ...model.topics[1], guid: TOPIC_B.toUpperCase(), type: undefined, status: undefined, comments: [{ guid: COMMENT_1, text: "", verbalStatus: "Closed" }], viewpoints: [{ guid: VIEW_2, selected: ["0Gl71cVurFn8bxAOox6M4X"], colorings: [{ color: "3498db", guids: [] }], lines: [], clippingPlanes: [] }] }] } as unknown as BcfFile;
  const text = (m: BcfFile, v: BcfWriteVersion, part: RegExp): string => {
    for (const [name, bytes] of unzip(writeBcf(m, v))) if (part.test(name)) return new TextDecoder().decode(bytes());
    return "";
  };
  const order = (xml: string, names: string[]): boolean => names.every((n, i) => i === 0 || (xml.indexOf(`<${names[i - 1]}`) >= 0 && xml.indexOf(`<${names[i - 1]}`) < xml.indexOf(`<${n}`)));
  const topicOrder = ["ReferenceLink", "Title", "Priority", "Labels", "CreationDate", "CreationAuthor", "ModifiedDate", "ModifiedAuthor", "DueDate", "AssignedTo", "Stage", "Description", "RelatedTopic"];
  for (const v of ["2.1", "3.0"] as BcfWriteVersion[]) check(order(text(model, v, new RegExp(`${TOPIC_A}/markup`)), topicOrder), `${v}: a topic's elements are in the schema's order`);
  const m21 = text(bare, "2.1", /markup/);
  const m30 = text(bare, "3.0", /markup/);
  check(/<CreationDate>1970/.test(m21) && /<CreationAuthor>Unknown/.test(m21) && !/TopicType=/.test(m21), "2.1: a topic with no date or author still states both");
  check(/TopicType="Issue" TopicStatus="Closed"/.test(m30) && !/<Comment\/>|<Comment><\/Comment>/.test(m30), "3.0: a type and the comment's status are stated, an empty comment is not");
  check(m30.includes(`Guid="${TOPIC_B}"`) && m21.includes(`Guid="${TOPIC_B.toUpperCase()}"`), "3.0: Guids are in lower case");
  check(/<Visibility DefaultVisibility="true"\/>/.test(text(bare, "2.1", /bcfv/)) && !/Coloring/.test(text(bare, "2.1", /bcfv/)), "2.1: a selection has its Visibility, and a colour on nothing is left out");
  check(/<TopicStatus>Closed</.test(text(bare, "3.0", /extensions/)), "3.0: extensions.xml lists what the topics use");
  // characters XML 1.0 forbids (a vertical tab from a word processor) are left out of the text; tab and line feed stay
  const dirty = { ...bare, topics: [{ ...bare.topics[0], title: "Wall\u000B one\u0001", description: "a\u000Cb\tc\nd\u0000" }] } as BcfFile;
  for (const v of ["2.1", "3.0"] as BcfWriteVersion[]) {
    const xml = text(dirty, v, /markup/);
    // a character XML 1.0 forbids would be found by this range, so any of them in the markup fails the check
    check(!/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(xml) && /<Title>Wall one<\/Title>/.test(xml) && /<Description>ab\tc\nd<\/Description>/.test(xml), `${v}: a vertical tab, form feed and control characters are left out of the text, tab and line feed kept`);
  }
}

{
  // the format lib writes the spec's version by default, the one asked for when named, and refuses one it doesn't write
  const byDefault = readBcf(bcf.write!(model), "d.bcfzip");
  check(byDefault.version === "2.1" && byDefault.topics.length === 2, "bcf.write with no version writes BCF 2.1");
  const as30 = readBcf(bcf.write!(model, { version: "3.0" }), "t.bcfzip");
  check(as30.version === "3.0" && as30.topics[0]?.comments.length === 2, "bcf.write with version 3.0 writes BCF 3.0");
  let refused = "";
  try {
    bcf.write!(model, { version: "1.0" });
  } catch (err) {
    refused = String(err);
  }
  check(/not written/.test(refused), "bcf.write refuses a version it does not write");
}

console.log(failures ? `${failures} failed` : "all checks passed");
process.exitCode = failures ? 1 : 0;
