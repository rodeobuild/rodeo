// Checks the BCF reader under Node. Run from web/:
//   npx tsx packages/bcf/src/bcf.check.ts
// Each version's layout is built here, in memory, as a deflated zip of topic folders: 2.0 with each
// component's own Selected, Visible and Color attributes, 2.1 with Selection, Visibility and Coloring,
// and 3.0 with comments, viewpoints, labels and references inside the Topic element and the 3.0
// extension files. Each is asserted field by field (titles, comments, the camera numbers, the selected
// and hidden guids, the colourings, the clipping planes, the lines, the snapshot's bytes, what is
// counted as skipped), then the files that must be refused, then the damaged markup that must be
// skipped with a warning. BCF_SAMPLES=<folder> also walks a folder of public .bcf and .bcfzip files,
// one row per file (its version, topics, viewpoints, comments, what was left out, its warnings).

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { zipFiles } from "@rodeo.build/codecs";
import { readBcf, type BcfFile, type BcfTopic } from "./read.ts";
import { bcfRows, bcfView, bcfViews } from "./bcfViews.ts";

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const enc = new TextEncoder();

/** A deflated zip of the named files: text, or bytes for a picture. */
function bcfZip(files: Record<string, string | Uint8Array>): Uint8Array {
  return zipFiles(
    Object.entries(files).map(([name, body]) => [name, typeof body === "string" ? enc.encode(body) : body] as const),
  );
}

/** Whether `f` throws an Error whose message has `text`. */
function throwsWith(f: () => unknown, text: string): boolean {
  try {
    f();
    return false;
  } catch (e) {
    return e instanceof Error && e.message.includes(text);
  }
}

const near = (a: number, b: number, tol = 1e-9): boolean => Math.abs(a - b) <= tol;
const vecNear = (a: readonly number[] | undefined, b: number[]): boolean => !!a && a.length === 3 && a.every((v, i) => near(v, b[i]));
const PNG = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);

// ---- 2.0: each component carries its own Selected, Visible and Color -------------------------------

const V20_TOPIC = "63e78882-7c6a-4bf7-8982-fc478afb9c97";
const V20_VIEW = "8dc86298-9737-40b4-a448-98a9e953293a";
const v20Markup = `<?xml version="1.0" encoding="utf-8"?>
<Markup>
  <Header>
    <File IfcProject="0M6o7Znnv7hxsbWgeu7oQq" isExternal="false">
      <Filename>Pile.ifc</Filename>
      <Date>2014-10-27T16:27:27Z</Date>
    </File>
  </Header>
  <Topic Guid="${V20_TOPIC}" TopicType="Structural" TopicStatus="Open">
    <ReferenceLink>https://example.com/issue</ReferenceLink>
    <Title>Maximum Content</Title>
    <Priority>High</Priority>
    <Index>0</Index>
    <Labels>Structural</Labels>
    <Labels>IT Development</Labels>
    <CreationDate>2017-05-12T10:26:20.4410751Z</CreationDate>
    <CreationAuthor>a@example.com</CreationAuthor>
    <ModifiedDate>2015-06-21T14:22:47Z</ModifiedDate>
    <ModifiedAuthor>b@example.com</ModifiedAuthor>
    <AssignedTo>c@example.com</AssignedTo>
    <Description>All the information.</Description>
    <BimSnippet SnippetType="JSON">
      <Reference>JsonElement.json</Reference>
      <ReferenceSchema>http://json-schema.org</ReferenceSchema>
    </BimSnippet>
    <DocumentReferences isExternal="true">
      <ReferencedDocument>https://example.com/spec</ReferencedDocument>
      <Description>Spec</Description>
    </DocumentReferences>
    <RelatedTopics Guid="5019D939-62A4-45D9-B205-FAB602C98FE8" />
  </Topic>
  <Comment Guid="780fae52-c432-42be-adea-ff3e7a8cd8e1">
    <VerbalStatus>Open</VerbalStatus>
    <Status>Open</Status>
    <Date>2015-08-31T12:40:17Z</Date>
    <Author>a@example.com</Author>
    <Comment>First line.
Second line.</Comment>
    <Topic Guid="${V20_TOPIC}" />
  </Comment>
  <Comment Guid="39c4b780-1b48-44e5-9802-d359007aa44e">
    <VerbalStatus>Closed</VerbalStatus>
    <Status>Closed</Status>
    <Date>2015-08-31T13:07:11Z</Date>
    <Author>a@example.com</Author>
    <Comment>Refers to a viewpoint.</Comment>
    <Topic Guid="${V20_TOPIC}" />
    <Viewpoint Guid="${V20_VIEW}" />
  </Comment>
  <Viewpoints Guid="${V20_VIEW}">
    <Viewpoint>Viewpoint_${V20_VIEW}.bcfv</Viewpoint>
    <Snapshot>Snapshot_${V20_VIEW}.png</Snapshot>
  </Viewpoints>
</Markup>`;
const v20View = `<?xml version="1.0" encoding="utf-8"?>
<VisualizationInfo>
  <PerspectiveCamera>
    <CameraViewPoint><X>12.5</X><Y>-3</Y><Z>1.75</Z></CameraViewPoint>
    <CameraDirection><X>0</X><Y>1</Y><Z>0</Z></CameraDirection>
    <CameraUpVector><X>0</X><Y>0</Y><Z>1</Z></CameraUpVector>
    <FieldOfView>60</FieldOfView>
  </PerspectiveCamera>
  <Components>
    <Component IfcGuid="0fdpeZZEX3FwJ7x0ox5kzF" Selected="true" />
    <Component IfcGuid="23Zwlpd71EyvHlH6OZ77nK" Selected="true" />
    <Component IfcGuid="1E8YkwPMfB$h99jtn_uAjI" Visible="false">
      <OriginatingSystem>Allplan</OriginatingSystem>
    </Component>
    <Component IfcGuid="3DvyPxGIn8qR0KDwbL_9r1" Visible="true" Color="FF00FF00" />
  </Components>
  <Lines>
    <Line>
      <StartPoint><X>0</X><Y>0</Y><Z>0</Z></StartPoint>
      <EndPoint><X>0</X><Y>0</Y><Z>1</Z></EndPoint>
    </Line>
  </Lines>
  <ClippingPlanes>
    <ClippingPlane>
      <Location><X>0</X><Y>0</Y><Z>0</Z></Location>
      <Direction><X>0</X><Y>0</Y><Z>1</Z></Direction>
    </ClippingPlane>
    <ClippingPlane>
      <Location><X>1</X><Y>2</Y><Z>3</Z></Location>
      <Direction><X>0</X><Y>1</Y><Z>0</Z></Direction>
    </ClippingPlane>
  </ClippingPlanes>
</VisualizationInfo>`;
const v20Version = `<?xml version="1.0" encoding="utf-8"?>
<Version VersionId="2.0"><DetailedVersion>2.0</DetailedVersion></Version>`;
const projectBcfp = (id: string, name: string) => `<?xml version="1.0" encoding="utf-8"?>
<ProjectExtension>
  <Project ProjectId="${id}"><Name>${name}</Name></Project>
  <ExtensionSchema>extensions.xsd</ExtensionSchema>
</ProjectExtension>`;

const v20 = readBcf(
  bcfZip({
    "bcf.version": v20Version,
    "project.bcfp": projectBcfp("F338B6F0-A93E-40FF-A4D6-6117CD21EC2A", "Check 2.0"),
    "extensions.xsd": "<xs:schema/>",
    [`${V20_TOPIC}/markup.bcf`]: v20Markup,
    [`${V20_TOPIC}/Viewpoint_${V20_VIEW}.bcfv`]: v20View,
    [`${V20_TOPIC}/Snapshot_${V20_VIEW}.png`]: PNG,
    [`${V20_TOPIC}/second.json`]: "{}",
    [`${V20_TOPIC}/JsonElement.json`]: `{"element":"wall"}`,
    "9f2c0000-0000-4000-8000-000000000002/markup.bcf": `<?xml version="1.0"?><Markup><Topic Guid="9f2c0000-0000-4000-8000-000000000002" TopicType="Info" TopicStatus="Closed"><Title>Second topic</Title><CreationDate>2017-01-01T00:00:00Z</CreationDate><CreationAuthor>d@example.com</CreationAuthor></Topic><Comment Guid="aa000000-0000-4000-8000-000000000001"><Date>2017-01-02T00:00:00Z</Date><Author>d@example.com</Author><Comment>Only a comment.</Comment></Comment></Markup>`,
  }),
  "check-2.0.bcfzip",
);
check(v20.version === "2.0", `2.0: version is 2.0 (${v20.version})`);
check(v20.project?.id === "F338B6F0-A93E-40FF-A4D6-6117CD21EC2A" && v20.project?.name === "Check 2.0", "2.0: project id and name read from project.bcfp");
check(v20.topics.length === 2, `2.0: two topic folders read (${v20.topics.length})`);
const t20 = v20.topics.find((t) => t.guid === V20_TOPIC);
check(t20?.title === "Maximum Content" && t20?.type === "Structural" && t20?.status === "Open", "2.0: topic title, type and status");
check(t20?.priority === "High" && t20?.creationAuthor === "a@example.com" && t20?.assignedTo === "c@example.com", "2.0: priority, creation author and assigned to");
check(JSON.stringify(t20?.labels) === JSON.stringify(["Structural", "IT Development"]), `2.0: one Labels element per label (${JSON.stringify(t20?.labels)})`);
check(JSON.stringify(t20?.referenceLinks) === JSON.stringify(["https://example.com/issue"]), "2.0: reference link read");
check(t20?.comments.length === 2 && t20?.comments[0].text === "First line.\nSecond line." && t20?.comments[0].author === "a@example.com", "2.0: two comments, the text kept with its line break");
check(t20?.comments[1].viewpointGuid === V20_VIEW && t20?.comments[0].viewpointGuid === undefined, "2.0: a comment's viewpoint reference, and none where it has none");
const vp20 = t20?.viewpoints[0];
check(t20?.viewpoints.length === 1 && vp20?.guid === V20_VIEW, "2.0: one viewpoint with its Viewpoints guid");
check(vp20?.camera?.kind === "perspective" && vecNear(vp20?.camera?.position, [12.5, -3, 1.75]) && vecNear(vp20?.camera?.direction, [0, 1, 0]) && vecNear(vp20?.camera?.up, [0, 0, 1]), "2.0: perspective camera position, direction and up");
check(vp20?.camera?.fieldOfView === 60 && vp20?.camera?.viewToWorldScale === undefined, "2.0: field of view 60 degrees, no view scale");
check(JSON.stringify(vp20?.selected) === JSON.stringify(["0fdpeZZEX3FwJ7x0ox5kzF", "23Zwlpd71EyvHlH6OZ77nK"]), `2.0: Selected="true" components are the selection (${JSON.stringify(vp20?.selected)})`);
check(vp20?.visibility?.defaultVisible === false && JSON.stringify(vp20?.visibility?.exceptions) === JSON.stringify(["3DvyPxGIn8qR0KDwbL_9r1"]), "2.0: Visible=\"true\" components are the shown ones, so the default is hidden");
check(vp20?.colorings.length === 1 && vp20?.colorings[0].color === "FF00FF00" && JSON.stringify(vp20?.colorings[0].guids) === JSON.stringify(["3DvyPxGIn8qR0KDwbL_9r1"]), "2.0: a Color attribute on a component makes a colouring");
check(vp20?.lines.length === 1 && vecNear(vp20?.lines[0][1], [0, 0, 1]), "2.0: one line read from Lines");
check(vp20?.clippingPlanes.length === 2 && vecNear(vp20?.clippingPlanes[1].location, [1, 2, 3]) && vecNear(vp20?.clippingPlanes[1].direction, [0, 1, 0]), "2.0: two clipping planes with location and direction");
check(vp20?.snapshot?.name === `Snapshot_${V20_VIEW}.png` && Buffer.from(vp20?.snapshot?.bytes ?? []).equals(Buffer.from(PNG)), "2.0: snapshot name and its bytes");
check(t20?.bimSnippet?.type === "JSON" && t20.bimSnippet.reference === "JsonElement.json" && t20.bimSnippet.referenceSchema === "http://json-schema.org" && !t20.bimSnippet.isExternal && t20.bimSnippet.text === `{"element":"wall"}`, `2.0: the BIM snippet, its schema and its text from the zip (${JSON.stringify(t20?.bimSnippet)})`);
check(t20?.files.length === 1 && t20.files[0].filename === "Pile.ifc" && t20.files[0].ifcProject === "0M6o7Znnv7hxsbWgeu7oQq" && t20.files[0].date === "2014-10-27T16:27:27Z" && t20.files[0].isExternal === false, `2.0: the header's model file (${JSON.stringify(t20?.files)})`);
check(t20?.index === 0 && t20?.modifiedAuthor === "b@example.com", "2.0: the topic's Index and ModifiedAuthor");
check(t20?.documents.length === 1 && t20.documents[0].url === "https://example.com/spec" && t20.documents[0].description === "Spec" && !t20.documents[0].file, `2.0: an external DocumentReferences (plural, as 2.0 writes it) is a URL (${JSON.stringify(t20?.documents)})`);
check(JSON.stringify(t20?.relatedTopics) === JSON.stringify(["5019D939-62A4-45D9-B205-FAB602C98FE8"]), "2.0: RelatedTopics carrying its own Guid");
check(t20?.comments[0]?.status === "Open" && t20?.comments[0]?.verbalStatus === "Open" && t20?.comments[1]?.status === "Closed", "2.0: a comment's Status and VerbalStatus");
check(Object.keys(v20.skipped).every((k) => !/BimSnippet|Header file|Topic Index|ModifiedAuthor|DocumentReference|RelatedTopic/.test(k)), `2.0: nothing read is counted as skipped (${JSON.stringify(v20.skipped)})`);
check((v20.skipped["2.0 Visible=true component"] ?? 0) === 0, "2.0: Visible flags are used, nothing counted as skipped for them");
check((v20.skipped["file .json"] ?? 0) === 1 && (v20.skipped["extensions.xsd"] ?? 0) === 0 && (v20.skipped["file .xsd"] ?? 0) === 1, "2.0: an unused .json and the .xsd counted by kind");
check((v20.skipped["Comment Viewpoint"] ?? 0) === 0 && (v20.skipped["Comment Topic"] ?? 0) === 2, "2.0: the comments' Topic element counted");
check(v20.warnings !== undefined && v20.warnings.length === 0, "2.0: no warnings on a complete file");

// a 2.0 file whose only flags are Visible="false" keeps the default visible, with those as exceptions
const v20Hidden = readBcf(bcfZip({ "bcf.version": v20Version, [`${V20_TOPIC}/markup.bcf`]: v20Markup, [`${V20_TOPIC}/Viewpoint_${V20_VIEW}.bcfv`]: v20View.replace(` Visible="true" Color="FF00FF00"`, "") }), "hidden.bcfzip");
const hv = v20Hidden.topics[0].viewpoints[0];
check(hv.visibility?.defaultVisible === true && JSON.stringify(hv.visibility?.exceptions) === JSON.stringify(["1E8YkwPMfB$h99jtn_uAjI"]), "2.0: with only Visible=\"false\" flags, the default stays visible and those are the exceptions");
// a 2.0 file that lists every component as Visible="true" shows just those, the default being hidden
const v20Shown = readBcf(bcfZip({ "bcf.version": v20Version, [`${V20_TOPIC}/markup.bcf`]: v20Markup, [`${V20_TOPIC}/Viewpoint_${V20_VIEW}.bcfv`]: v20View.replace(`Visible="false"`, `Visible="true"`) }), "shown.bcfzip");
check(v20Shown.topics[0].viewpoints[0].visibility?.defaultVisible === false && v20Shown.topics[0].viewpoints[0].visibility?.exceptions.length === 2, "2.0: Visible=\"true\" flags alone hide the rest of the model");

// ---- 2.1: Selection, Visibility and Coloring, comments and viewpoints beside the Topic --------------

const V21_TOPIC = "63E78882-7C6A-4BF7-8982-FC478AFB9C97";
const V21_VIEW = "8dc86298-9737-40b4-a448-98a9e953293a";
const v21Markup = `<?xml version="1.0" encoding="utf-8"?>
<Markup>
  <Header>
    <File IfcProject="0M6o7Znnv7hxsbWgeu7oQq" isExternal="false">
      <Filename>Pile.ifc</Filename>
    </File>
  </Header>
  <Topic Guid="${V21_TOPIC}" TopicType="Structural" TopicStatus="Open">
    <Title>Two-one topic</Title>
    <Labels>Structural</Labels>
    <CreationDate>2015-06-21T12:00:00Z</CreationDate>
    <CreationAuthor>a@example.com</CreationAuthor>
    <DueDate>2015-07-01T00:00:00Z</DueDate>
    <Stage>Design</Stage>
    <DocumentReference isExternal="true">
      <ReferencedDocument>https://example.com/spec</ReferencedDocument>
    </DocumentReference>
    <RelatedTopic Guid="5019D939-62A4-45D9-B205-FAB602C98FE8" />
  </Topic>
  <Comment Guid="BD17158C-4267-4433-98C1-904F9B41CA50">
    <Date>2015-08-31T15:42:58Z</Date>
    <Author>a@example.com</Author>
    <Comment>Points at a view.</Comment>
    <Viewpoint Guid="${V21_VIEW}" />
  </Comment>
  <Viewpoints Guid="${V21_VIEW}">
    <Viewpoint>Viewpoint_${V21_VIEW}.bcfv</Viewpoint>
    <Snapshot>Snapshot_${V21_VIEW}.png</Snapshot>
    <Index>3</Index>
  </Viewpoints>
</Markup>`;
const v21View = `<?xml version="1.0" encoding="utf-8"?>
<VisualizationInfo Guid="${V21_VIEW}">
  <Components>
    <ViewSetupHints SpacesVisible="true" SpaceBoundariesVisible="false" OpeningsVisible="true" />
    <Selection>
      <Component IfcGuid="0cSRUx$EX1NRjqiKcYQ$a0" />
      <Component IfcGuid="1jQQiGIAnFzxOUzrdmJYDS" />
    </Selection>
    <Visibility DefaultVisibility="true">
      <Exceptions>
        <Component IfcGuid="0Gl71cVurFn8bxAOox6M4X"><OriginatingSystem>Allplan</OriginatingSystem></Component>
        <Component IfcGuid="23Zwlpd71EyvHlH6OZ77nK" />
      </Exceptions>
    </Visibility>
    <Coloring>
      <Color Color="3498db">
        <Component IfcGuid="0fdpeZZEX3FwJ7x0ox5kzF" />
      </Color>
    </Coloring>
  </Components>
  <OrthogonalCamera>
    <CameraViewPoint><X>1</X><Y>2</Y><Z>3</Z></CameraViewPoint>
    <CameraDirection><X>0</X><Y>0</Y><Z>-1</Z></CameraDirection>
    <CameraUpVector><X>0</X><Y>1</Y><Z>0</Z></CameraUpVector>
    <ViewToWorldScale>12.5</ViewToWorldScale>
  </OrthogonalCamera>
</VisualizationInfo>`;
const v21 = readBcf(
  bcfZip({
    "bcf.version": `<?xml version="1.0"?><Version VersionId="2.1"><DetailedVersion>2.1</DetailedVersion></Version>`,
    "project.bcfp": projectBcfp("F338B6F0-A93E-40FF-A4D6-6117CD21EC2A", "Check 2.1"),
    [`${V21_TOPIC}/markup.bcf`]: v21Markup,
    [`${V21_TOPIC}/Viewpoint_${V21_VIEW}.bcfv`]: v21View,
    [`${V21_TOPIC}/Snapshot_${V21_VIEW}.png`]: PNG,
  }),
  "check-2.1.bcf",
);
check(v21.version === "2.1" && v21.project?.name === "Check 2.1", "2.1: version and project name");
const t21 = v21.topics[0];
check(t21?.title === "Two-one topic" && t21?.comments.length === 1 && t21?.comments[0].viewpointGuid === V21_VIEW, "2.1: title, and a comment beside the topic with its viewpoint");
check(t21?.dueDate === "2015-07-01T00:00:00Z" && t21?.labels[0] === "Structural", "2.1: due date and label");
const vp21 = t21?.viewpoints[0];
check(vp21?.index === 3, "2.1: viewpoint index from Viewpoints");
check(vp21?.camera?.kind === "orthogonal" && vp21?.camera?.viewToWorldScale === 12.5 && vp21?.camera?.fieldOfView === undefined, "2.1: orthogonal camera with its view-to-world scale");
check(JSON.stringify(vp21?.selected) === JSON.stringify(["0cSRUx$EX1NRjqiKcYQ$a0", "1jQQiGIAnFzxOUzrdmJYDS"]), "2.1: Selection components");
check(vp21?.visibility?.defaultVisible === true && JSON.stringify(vp21?.visibility?.exceptions) === JSON.stringify(["0Gl71cVurFn8bxAOox6M4X", "23Zwlpd71EyvHlH6OZ77nK"]), "2.1: Visibility exceptions with DefaultVisibility true");
check(vp21?.colorings.length === 1 && vp21?.colorings[0].color === "3498db" && JSON.stringify(vp21?.colorings[0].guids) === JSON.stringify(["0fdpeZZEX3FwJ7x0ox5kzF"]), "2.1: Coloring Color with its components");
check((v21.skipped["ViewSetupHints"] ?? 0) === 1 && !v21.skipped["Stage"] && !v21.skipped["DocumentReference"] && !v21.skipped["RelatedTopic"], "2.1: view setup hints counted; stage, document reference and related topic read");
check(t21?.stage === "Design" && t21?.documents[0]?.url === "https://example.com/spec" && JSON.stringify(t21?.relatedTopics) === JSON.stringify(["5019D939-62A4-45D9-B205-FAB602C98FE8"]), `2.1: stage, an external DocumentReference and a RelatedTopic (${JSON.stringify([t21?.stage, t21?.documents, t21?.relatedTopics])})`);
check((v21.skipped["OriginatingSystem"] ?? 0) === 1, "2.1: OriginatingSystem counted");

// ---- 3.0: comments and viewpoints in Topic, wrapped labels, references and extension files ---------

const V30_TOPIC = "bee19eb8-3ec0-4e0d-90df-52afc806beaf";
const V30_VIEW = "064ad3a0-f778-4b7a-b928-614ab5e27d90";
const v30Markup = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Markup xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <Header>
    <Files>
      <File IsExternal="true" IfcProject="2SugUv4EX5LAhcVpDp2dUH">
        <Filename>BCF-ARK</Filename>
        <Date>2021-01-04T09:37:45.000Z</Date>
      </File>
      <File IsExternal="true">
        <Filename>BCF-MEP</Filename>
      </File>
    </Files>
  </Header>
  <Topic Guid="${V30_TOPIC}" ServerAssignedId="4" TopicStatus="Open" TopicType="Error">
    <ReferenceLinks>
      <ReferenceLink>https://example.com/three</ReferenceLink>
    </ReferenceLinks>
    <Title>Labels</Title>
    <Priority>High</Priority>
    <Labels>
      <Label>Architects</Label>
      <Label>Engineers</Label>
    </Labels>
    <CreationDate>2021-02-17T09:08:17.927Z</CreationDate>
    <CreationAuthor>Architect@example.com</CreationAuthor>
    <ModifiedDate>2021-02-17T09:08:17.927Z</ModifiedDate>
    <ModifiedAuthor>Architect@example.com</ModifiedAuthor>
    <DueDate>2021-03-01T00:00:00.000Z</DueDate>
    <AssignedTo>Engineer@example.com</AssignedTo>
    <Stage>Coordination</Stage>
    <Description>Wrapped in 3.0.</Description>
    <DocumentReferences>
      <DocumentReference Guid="1b66b5cb-18b4-4edd-a700-d02c3a673710">
        <Url>https://example.com/doc</Url>
      </DocumentReference>
      <DocumentReference Guid="048e898f-555f-47c3-a273-6c664fb2ef69">
        <DocumentGuid>b1d1b7f0-60b9-457d-ad12-16e0fb997bc5</DocumentGuid>
        <Description>A note</Description>
      </DocumentReference>
    </DocumentReferences>
    <RelatedTopics>
      <RelatedTopic Guid="5019d939-62a4-45d9-b205-fab602c98fe8" />
    </RelatedTopics>
    <Comments>
      <Comment Guid="be7e5ead-6d29-48b1-a634-2a7bdcf11df1">
        <Date>2021-02-17T09:08:17.927Z</Date>
        <Author>Architect@example.com</Author>
        <Comment>Here is a viewpoint too.</Comment>
        <Viewpoint Guid="${V30_VIEW}" />
      </Comment>
    </Comments>
    <Viewpoints>
      <ViewPoint Guid="${V30_VIEW}">
        <Viewpoint>Viewpoint_${V30_VIEW}.bcfv</Viewpoint>
        <Snapshot>Snapshot_${V30_VIEW}.png</Snapshot>
      </ViewPoint>
    </Viewpoints>
  </Topic>
</Markup>`;
const v30View = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<VisualizationInfo Guid="${V30_VIEW}">
  <Components>
    <Selection>
      <Component IfcGuid="1m5wAJelDFdhn6qBdOGjos"><OriginatingSystem>https://example.com</OriginatingSystem></Component>
    </Selection>
    <Visibility DefaultVisibility="false">
      <ViewSetupHints SpacesVisible="false" SpaceBoundariesVisible="false" OpeningsVisible="false"/>
      <Exceptions>
        <Component IfcGuid="1bbI761TbBCOoIa5Kt6PXt" />
      </Exceptions>
    </Visibility>
    <Coloring>
      <Color Color="FF0000">
        <Components>
          <Component IfcGuid="0Gl71cVurFn8bxAOox6M4X" />
        </Components>
      </Color>
    </Coloring>
  </Components>
  <PerspectiveCamera>
    <CameraViewPoint><X>21.9</X><Y>-24.8</Y><Z>19.6</Z></CameraViewPoint>
    <CameraDirection><X>-0.5</X><Y>0.5</Y><Z>-0.5</Z></CameraDirection>
    <CameraUpVector><X>-0.4</X><Y>0.4</Y><Z>0.8</Z></CameraUpVector>
    <FieldOfView>60.0</FieldOfView>
    <AspectRatio>1.5</AspectRatio>
  </PerspectiveCamera>
  <Lines/>
  <ClippingPlanes/>
  <Bitmaps>
    <Bitmap><Format>png</Format><Reference>pic.png</Reference></Bitmap>
  </Bitmaps>
</VisualizationInfo>`;
const v30 = readBcf(
  bcfZip({
    "bcf.version": `<?xml version="1.0" encoding="UTF-8"?><Version VersionId="3.0" xsi:schemaLocation="version.xsd"/>`,
    "project.bcfp": `<?xml version="1.0"?><ProjectInfo><Project ProjectId="de894a86-3a08-4ea0-b2d1-6c222b5602d1"><Name>Check 3.0</Name></Project></ProjectInfo>`,
    "documents.xml": `<DocumentInfo><Documents><Document Guid="b1d1b7f0-60b9-457d-ad12-16e0fb997bc5"><Filename>Note.txt</Filename></Document></Documents></DocumentInfo>`,
    "documents/b1d1b7f0-60b9-457d-ad12-16e0fb997bc5": "hello",
    "extensions.xml": `<Extensions><TopicTypes><TopicType>Error</TopicType></TopicTypes></Extensions>`,
    [`${V30_TOPIC}/markup.bcf`]: v30Markup,
    [`${V30_TOPIC}/Viewpoint_${V30_VIEW}.bcfv`]: v30View,
    [`${V30_TOPIC}/Snapshot_${V30_VIEW}.png`]: PNG,
  }),
  "check-3.0.bcf",
);
check(v30.version === "3.0" && v30.project?.id === "de894a86-3a08-4ea0-b2d1-6c222b5602d1" && v30.project?.name === "Check 3.0", "3.0: version and ProjectInfo read");
const t30 = v30.topics[0];
check(t30?.title === "Labels" && t30?.type === "Error" && t30?.status === "Open", "3.0: title, TopicType and TopicStatus attributes");
check(JSON.stringify(t30?.labels) === JSON.stringify(["Architects", "Engineers"]), "3.0: labels inside a Labels element");
check(JSON.stringify(t30?.referenceLinks) === JSON.stringify(["https://example.com/three"]), "3.0: reference link inside ReferenceLinks");
check(t30?.dueDate === "2021-03-01T00:00:00.000Z" && t30?.priority === "High" && t30?.modifiedDate === "2021-02-17T09:08:17.927Z", "3.0: due date, priority and modified date");
check(t30?.comments.length === 1 && t30?.comments[0].viewpointGuid === V30_VIEW && t30?.comments[0].text === "Here is a viewpoint too.", "3.0: comment inside Comments with its viewpoint");
const vp30 = t30?.viewpoints[0];
check(t30?.viewpoints.length === 1 && vp30?.guid === V30_VIEW && vp30?.snapshot?.name === `Snapshot_${V30_VIEW}.png`, "3.0: viewpoint from ViewPoint, with its snapshot name");
check(vp30?.camera?.kind === "perspective" && vecNear(vp30?.camera?.position, [21.9, -24.8, 19.6]) && vp30?.camera?.fieldOfView === 60 && vp30?.camera?.aspectRatio === 1.5, "3.0: perspective camera, field of view and aspect ratio");
check(JSON.stringify(vp30?.selected) === JSON.stringify(["1m5wAJelDFdhn6qBdOGjos"]), "3.0: selection");
check(vp30?.visibility?.defaultVisible === false && JSON.stringify(vp30?.visibility?.exceptions) === JSON.stringify(["1bbI761TbBCOoIa5Kt6PXt"]), "3.0: visibility with DefaultVisibility false and an exception");
check(vp30?.colorings.length === 1 && vp30?.colorings[0].color === "FF0000" && JSON.stringify(vp30?.colorings[0].guids) === JSON.stringify(["0Gl71cVurFn8bxAOox6M4X"]), "3.0: Color > Components > Component");
check(vp30?.lines.length === 0 && vp30?.clippingPlanes.length === 0, "3.0: empty lines and clipping planes");
check(t30?.stage === "Coordination" && t30?.modifiedAuthor === "Architect@example.com" && (v30.skipped["ServerAssignedId"] ?? 0) === 1, "3.0: stage and ModifiedAuthor read, ServerAssignedId counted");
check(t30?.files.length === 2 && t30.files[0].filename === "BCF-ARK" && t30.files[0].ifcProject === "2SugUv4EX5LAhcVpDp2dUH" && t30.files[0].isExternal && t30.files[1].filename === "BCF-MEP" && t30.files[1].ifcProject === undefined, `3.0: two model files from Header > Files (${JSON.stringify(t30?.files)})`);
check(t30?.documents.length === 2 && t30.documents[0].url === "https://example.com/doc" && t30.documents[0].guid === "1b66b5cb-18b4-4edd-a700-d02c3a673710", "3.0: a DocumentReference with a Url");
const doc30 = t30?.documents[1];
check(doc30?.documentGuid === "b1d1b7f0-60b9-457d-ad12-16e0fb997bc5" && doc30.description === "A note" && doc30.file?.name === "Note.txt" && new TextDecoder().decode(doc30.file.bytes) === "hello", `3.0: a DocumentGuid found through documents.xml, its file named by Filename (${JSON.stringify({ ...doc30, file: doc30?.file?.name })})`);
check(JSON.stringify(t30?.relatedTopics) === JSON.stringify(["5019d939-62a4-45d9-b205-fab602c98fe8"]), "3.0: RelatedTopics > RelatedTopic");
check(!v30.skipped["documents.xml"] && (v30.skipped["extensions.xml"] ?? 0) === 1 && !v30.skipped["file (no extension)"], `3.0: documents.xml and the document read, extensions.xml counted (${JSON.stringify(v30.skipped)})`);
check((v30.skipped["Bitmap"] ?? 0) === 1 && (v30.skipped["ViewSetupHints"] ?? 0) === 1 && !v30.skipped["DocumentReference"] && !v30.skipped["RelatedTopic"], "3.0: bitmap and view setup hints counted");

// ---- refusals and damaged files --------------------------------------------------------------------

check(throwsWith(() => readBcf(enc.encode("<xml/>"), "plain.bcf"), "zip archive"), "refuses bytes that are not a zip");
check(throwsWith(() => readBcf(new Uint8Array(0), "empty.bcf"), "isn't a BCF file"), "refuses an empty file");
check(throwsWith(() => readBcf(bcfZip({ "bcf.version": v20Version, "project.bcfp": "<x/>" }), "nomarkup.bcfzip"), "markup.bcf"), "refuses a zip with no markup.bcf");
const notMarkup = readBcf(bcfZip({ "a/markup.bcf": `<?xml version="1.0"?><Other/>` }), "other.bcfzip");
check(notMarkup.topics.length === 0 && (notMarkup.warnings ?? []).some((w) => w.includes("not a BCF markup")), "a markup whose root is not Markup is skipped with a warning");
const damaged = readBcf(bcfZip({ "a/markup.bcf": `<Markup><Topic Guid="x"><Title>open`, "b/markup.bcf": v20Markup }), "damaged.bcfzip");
check(damaged.topics.length === 1 && (damaged.skipped["markup.bcf not readable"] ?? 0) === 1, "a damaged markup is skipped and counted; the good topic still reads");
const noView = readBcf(bcfZip({ "bcf.version": v20Version, [`${V20_TOPIC}/markup.bcf`]: v20Markup }), "noview.bcfzip");
check(noView.topics[0].viewpoints[0].camera === undefined && noView.topics[0].viewpoints[0].snapshot === undefined && (noView.warnings ?? []).some((w) => w.includes("names no .bcfv")), "a viewpoint whose .bcfv is missing keeps its guid and is warned about");

// ---- real files, when a folder is given ----------------------------------------------------------

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(bcf|bcfzip)$/i.test(name)) out.push(p);
  }
  return out;
}

function summary(r: BcfFile): string {
  const vps = r.topics.flatMap((t) => t.viewpoints);
  const cams = vps.filter((v) => v.camera).length;
  const comments = r.topics.reduce((n, t) => n + t.comments.length, 0);
  const selected = vps.reduce((n, v) => n + v.selected.length, 0);
  const hidden = vps.reduce((n, v) => n + (v.visibility?.exceptions.length ?? 0), 0);
  const skipped = Object.entries(r.skipped).map(([k, n]) => `${k}:${n}`).join(", ");
  return `version ${r.version} · topics ${r.topics.length} · comments ${comments} · viewpoints ${vps.length} (cameras ${cams}, selected ${selected}, exceptions ${hidden}) · warnings ${r.warnings?.length ?? 0} · skipped ${skipped || "none"}`;
}

// ---- placing: cameras as named views in millimetres, and the issues worksheet's rows (bcfViews.ts) ----------------
{
  const near = (a: readonly number[], b: readonly number[]): boolean => a.every((x, i) => Math.abs(x - b[i]) < 1e-6);
  // a perspective camera 5 m south of the origin and 2 m up, looking north, with an up a little off square
  const v = bcfView("p", { kind: "perspective", position: [0, -5, 2], direction: [0, 2, 0], up: [0, 0.1, 1], fieldOfView: 60, aspectRatio: 2 })!;
  check(near(v.location, [0, -5000, 2000]), "placing: the camera's position in millimetres");
  check(near(v.direction, [0, 1, 0]) && near(v.up, [0, 0, 1]) && near(v.right, [1, 0, 0]), `placing: the direction made a unit, up squared to it, right = direction × up (got up ${v.up}, right ${v.right})`);
  check(near(v.target!, [0, 5000, 2000]), "placing: the view looks at a point 10 m ahead");
  const fov = (2 * Math.atan(v.frustum.top / v.frustum.near) * 180) / Math.PI;
  check(v.projection === "perspective" && Math.abs(fov - 60) < 1e-9 && Math.abs(v.frustum.right / v.frustum.top - 2) < 1e-9, `placing: 60° up the view and the aspect ratio kept (got ${fov})`);
  const o = bcfView("o", { kind: "orthogonal", position: [1, 1, 10], direction: [0, 0, -1], up: [0, 1, 0], viewToWorldScale: 20 })!;
  check(o.projection === "parallel" && o.frustum.top === 10000 && o.frustum.bottom === -10000, "placing: an orthogonal view 20 m high is 10,000 mm each way of its axis");
  // a 16:9 camera seen in a 4:3 view is made taller by 16/9 ÷ 4/3, keeping its width; a wider view is left as it is
  const wide = bcfView("w", { kind: "orthogonal", position: [0, 0, 10], direction: [0, 0, -1], up: [0, 1, 0], viewToWorldScale: 9, aspectRatio: 16 / 9 }, 4 / 3)!;
  check(Math.abs(wide.frustum.top - 6000) < 1e-6 && Math.abs(wide.frustum.right - 8000) < 1e-6, `placing: a 16:9 orthogonal camera in a 4:3 view keeps its 16 m width (got ${wide.frustum.right * 2} by ${wide.frustum.top * 2})`);
  const persp = bcfView("p2", { kind: "perspective", position: [0, 0, 0], direction: [1, 0, 0], up: [0, 0, 1], fieldOfView: 60, aspectRatio: 2 }, 1)!;
  check(Math.abs(persp.frustum.right - 2 * Math.tan(Math.PI / 6)) < 1e-9, "placing: a 2:1 perspective camera in a square view keeps its width");
  const legacy = bcfView("l", { kind: "perspective", position: [0, 0, 0], direction: [1, 0, 0], up: [0, 0, 1], fieldOfView: 60 }, 1.6)!;
  check(Math.abs(legacy.frustum.top - Math.tan(Math.PI / 6)) < 1e-9, "placing: a 2.x camera with no aspect ratio is read as 1, so a wider view keeps its angle");
  const z = bcfView("z", { kind: "perspective", position: [0, 0, 0], direction: [0, 0, -1], up: [0, 0, 1] })!;
  check(near(z.up, [0, 1, 0]), "placing: an up along the direction falls back to y");
  check(bcfView("none", { kind: "perspective", position: [0, 0, 0], direction: [0, 0, 0], up: [0, 0, 1] }) === null, "placing: a camera with no direction makes no view");

  const cam = { kind: "perspective" as const, position: [0, 0, 0] as [number, number, number], direction: [1, 0, 0] as [number, number, number], up: [0, 0, 1] as [number, number, number] };
  const vp = (guid: string, withCamera = true) => ({ guid, camera: withCamera ? cam : undefined, selected: [], colorings: [], lines: [], clippingPlanes: [] });
  const topic = (title: string, viewpoints: ReturnType<typeof vp>[], more: Partial<BcfTopic> = {}): BcfTopic => ({ guid: title, title, labels: [], referenceLinks: [], comments: [], viewpoints, files: [], documents: [], relatedTopics: [], ...more });
  const file: BcfFile = {
    version: "3.0",
    skipped: {},
    topics: [
      topic("Clash", [vp("a")], { status: "Open", priority: "High", assignedTo: "someone@example.com", dueDate: "2026-12-24T00:00:00Z", creationAuthor: "a@example.com", creationDate: "2026-12-07T10:00:00+00:00", description: "Duct through beam", comments: [{ guid: "c1", text: "Moved the duct", author: "b@example.com", date: "2026-12-08T09:00:00Z", viewpointGuid: "a" }, { guid: "c2", text: "  ", author: "b@example.com" }] }),
      topic("Clash", [vp("b"), vp("c", false), vp("d")]),
      topic("No views", []),
    ],
  };
  const { views, names } = bcfViews(file, new Set(["Clash"]));
  check(views.map((x) => x.name).join("|") === "Clash 2|Clash (1)|Clash (2)", `placing: one view per camera, named after the topic, numbered when a topic has several and kept apart from names taken (got ${views.map((x) => x.name).join("|")})`);
  const rows = bcfRows(file, names);
  check(rows.length === 1 + 3 + 1 + 1, `placing: a header, a row per topic, the description and the non-empty comment (got ${rows.length})`);
  check(rows[1].map((c) => c?.value ?? "").join("|") === "Clash|Open|High|someone@example.com|2026-12-24|a@example.com|2026-12-07|Clash 2", `placing: the topic row (got ${rows[1].map((c) => c?.value ?? "").join("|")})`);
  check(rows[3][0]?.value === "“Moved the duct”" && rows[3][7]?.value === "Clash 2" && rows[3][6]?.value === "2026-12-08", "placing: a comment row names its author, day and the view it was made on");
  check(rows[4][7]?.value === "Clash (1), Clash (2)" && rows[5][7] === null, "placing: a topic lists its views; one with none lists nothing");
  const extra: BcfFile = { version: "3.0", skipped: {}, topics: [topic("Main", [], { files: [{ filename: "A.ifc", isExternal: true }], documents: [{ url: "https://example.com/d", description: "Spec" }, { description: "N.txt", file: { name: "N.txt", bytes: new Uint8Array() } }], relatedTopics: ["T2", "gone"] }), { ...topic("Other", []), guid: "t2" }] };
  const extraRows = bcfRows(extra, bcfViews(extra, new Set()).names).map((r) => r[0]?.value ?? "");
  check(JSON.stringify(extraRows.slice(2, 6)) === JSON.stringify(["Models: A.ifc", "Document: Spec — https://example.com/d", "Document: N.txt", "Related: Other, gone"]), `placing: a topic's models, documents and related topics (by title when in the file) (${JSON.stringify(extraRows)})`);
}

// ---- text encodings: UTF-16 by its byte order mark, ISO-8859-1 by its declaration ----------------
// Some exporters write their markup as UTF-16 (with a byte order mark) or as Latin-1 (declared so); each must read the
// same as its UTF-8 twin.
const utf16le = (s: string): Uint8Array => {
  const out = new Uint8Array(2 + s.length * 2);
  out.set([0xff, 0xfe]);
  for (let i = 0; i < s.length; i++) {
    out[2 + i * 2] = s.charCodeAt(i) & 0xff;
    out[3 + i * 2] = s.charCodeAt(i) >> 8;
  }
  return out;
};
const latin1 = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0));
const encMarkup = (title: string, comment: string, decl: string): string => `<?xml version="1.0" encoding="${decl}"?>
<Markup><Topic Guid="9f2d0000-0000-4000-8000-00000000000a" TopicType="Issue" TopicStatus="Open"><Title>${title}</Title><CreationDate>2020-01-01T00:00:00Z</CreationDate><CreationAuthor>a@example.com</CreationAuthor></Topic><Comment Guid="9f2d0000-0000-4000-8000-00000000000b"><Date>2020-01-01T00:00:00Z</Date><Author>a@example.com</Author><Comment>${comment}</Comment></Comment></Markup>`;
const encVersion = `<?xml version="1.0" encoding="utf-8"?>
<Version VersionId="2.1"><DetailedVersion>2.1</DetailedVersion></Version>`;
const enc16 = readBcf(
  bcfZip({
    "bcf.version": encVersion,
    "9f2d0000-0000-4000-8000-00000000000a/markup.bcf": utf16le(encMarkup("Caf\u00e9 wall \u2014 north", "Th\u00e9 line", "UTF-16")),
  }),
  "utf16.bcfzip",
);
check(enc16.topics[0]?.title === "Caf\u00e9 wall \u2014 north" && enc16.topics[0]?.comments[0]?.text === "Th\u00e9 line", `a UTF-16 markup with a byte order mark reads as its text (${enc16.topics[0]?.title})`);
const enc1 = readBcf(
  bcfZip({
    "bcf.version": encVersion,
    "9f2d0000-0000-4000-8000-00000000000a/markup.bcf": latin1(encMarkup("Caf\u00e9 wall", "Th\u00e9 line", "ISO-8859-1")),
  }),
  "latin1.bcfzip",
);
check(enc1.topics[0]?.title === "Caf\u00e9 wall" && enc1.topics[0]?.comments[0]?.text === "Th\u00e9 line", `an ISO-8859-1 markup, declared so, reads its accents (${enc1.topics[0]?.title})`);

const samples = process.env.BCF_SAMPLES;
if (samples) {
  for (const file of walk(samples)) {
    const rel = file.slice(samples.length + 1);
    try {
      const r = readBcf(new Uint8Array(readFileSync(file)), rel);
      console.log(`row  ${rel} · ${summary(r)}`);
      for (const w of (r.warnings ?? []).slice(0, 3)) console.log(`     warning: ${w}`);
    } catch (e) {
      console.log(`row  ${rel} · REFUSED: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
}

console.log(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
