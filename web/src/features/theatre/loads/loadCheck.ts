// The Load Check window (Stage > Loads and Power > Load Check…): each drawn truss or pipe with what hangs on it and
// its hoists, then each hanging position with no member drawn (its instruments, pipe, typed hoists and their reactions),
// all checked against the capacities. A row opens its Detail tab, with the batten or member drawn to scale, its hoists,
// and its shear and bending; a click selects the member in the drawing. The Hoist Loads tab lists each hoist, with an
// Add to Drawing worksheet. A planning check, not an engineer's calculation: it doesn't check cable, shackles,
// bridles or dynamic loads. The pure parts are rigCheck.ts, positions.ts and beam.ts.

import { h } from "../../../app/dom.ts";
import { attempt } from "../../../app/commands.ts";
import { setSelection, store } from "../../../app/state.ts";
import { toast } from "../../../app/toast.ts";
import { formatLength, parseLength } from "@rodeo.build/vwx/units";
import type { NewSheetCell, NewWorksheet, Pt } from "@rodeo.build/vwx";
import type { Fixture } from "@rodeo.build/stage/fixture";
import { fixtures } from "../instrument.ts";
import { readShow, writeShow } from "../show.ts";
import { POSITIONS_KEY, type PositionInfo } from "@rodeo.build/stage/showTypes";
import { hasStageFrame, lengthText, stageFrame, stageHint } from "../stageTool.ts";
import { toStage } from "@rodeo.build/stage/stageFrame";
import { csvOf, dataTable, downloadText, noteLine, openPanel, tabs, type Column, type OpenPanel, type Tab } from "../ui.ts";
import type { BeamStation } from "@rodeo.build/stage/loadBeam";
import { imperial, kgOf, kgText, LB_PER_KG, svgNode, watchDrawing, weightLines } from "./loadsUi.ts";
import { checkOf, infoOf, NO_POSITION, PIPE_KG_PER_M, positionsOf, type Hang, type LoadPosition, type PositionCheck } from "@rodeo.build/stage/loadPositions";
import { startStageWasm } from "../../../app/stageWasm.ts";
import { checkRig, type HoistOn, type MemberCheck, type RigCheck } from "./rigCheck.ts";
import type { RigHoist } from "../rigging/types.ts";
import { rigging } from "../rigging/rigging.ts";
import { freeName } from "../connectcad/ccadReports.ts";

const PIPE_KEY = "loads.pipe";
/** the batten drawings are this wide in their own units; the window scales them */
const VIEW_W = 640;
const PLOT_LEFT = 44;
const PLOT_RIGHT = VIEW_W - 44;
const CHECK_NOTE = "A planning check, not an engineer's calculation. A qualified rigger must sign off the hang.";
/** the Hoist Loads worksheet's width, points: its columns are scaled to fit */
const SHEET_WIDTH_PT = 540;

interface Row {
  readonly pos: LoadPosition;
  readonly check: PositionCheck;
}

/** The drawn rigging checked against the instruments, from the drawing as it is now. */
function checkNow(): RigCheck {
  return checkRig(rigging(), fixtures(), imperial());
}

/** Each position with no member drawn, with its pipe counted, from the drawing as it is now. */
function rowsNow(unassigned: readonly Fixture[]): Row[] {
  const pipe = readShow<number>(PIPE_KEY, PIPE_KG_PER_M);
  const infos = readShow<PositionInfo[]>(POSITIONS_KEY, []);
  return positionsOf(unassigned, infos, stageFrame()).map((pos) => ({ pos, check: checkOf(pos, pipe) }));
}

function infosNow(): PositionInfo[] {
  return readShow<PositionInfo[]>(POSITIONS_KEY, []);
}

/** Saves one position's limits, the other positions' kept. */
function saveInfo(label: string, next: PositionInfo): void {
  writeShow(label, POSITIONS_KEY, [...infosNow().filter((i) => i.name !== next.name), next]);
}

/** Red over 100% of a capacity, amber from 80%. */
function useClass(pct: number | null): string | undefined {
  if (pct === null) return undefined;
  return pct > 100 ? "th-bad" : pct >= 80 ? "th-warn" : undefined;
}

/** A moment in kg·m, or in lb·ft for a drawing in feet and inches. */
function momentText(kgM: number): string {
  return imperial() ? `${(kgM * LB_PER_KG * 3.28084).toFixed(1)} lb·ft` : `${kgM.toFixed(1)} kg·m`;
}

/** A kg figure in the drawing's units, whole, as the status words say it. */
function unitWords(kg: number): string {
  return imperial() ? `${Math.ceil(kg * LB_PER_KG - 0.01)} lb` : `${Math.ceil(kg - 0.01)} kg`;
}

/** Sets one limit of a position from typed text in kg, then redraws. */
function editLimit(r: Row, text: string, set: (info: PositionInfo, kg: number) => PositionInfo, redraw: () => void): void {
  const kg = kgOf(text);
  if (kg === null) toast("Enter a weight in kg, 0 or more.", "info");
  else if (r.pos.name === NO_POSITION) toast("Instruments with no Position hang on no batten. Give them a Position first.", "info");
  else saveInfo("Set Limit", set(infoOf(r.pos.name, infosNow()), kg));
  redraw();
}

function columnsFor(redraw: () => void): Column<Row>[] {
  return [
    { label: "Position", value: (r) => r.pos.name },
    { label: "Instruments", value: (r) => r.pos.hangs.length, numeric: true },
    { label: "Weight", value: (r) => kgText(r.pos.instrumentKg), numeric: true },
    { label: "Pipe Weight", value: (r) => kgText(r.check.pipeKg), numeric: true },
    { label: "Total", value: (r) => kgText(r.check.totalKg), numeric: true },
    {
      label: "Capacity (kg)",
      value: (r) => (r.pos.capacityKg > 0 ? r.pos.capacityKg : ""),
      numeric: true,
      edit: (r, text) => editLimit(r, text, (i, kg) => ({ ...i, capacityKg: kg }), redraw),
    },
    { label: "Use %", value: (r) => (r.check.usePct === null ? "" : `${Math.round(r.check.usePct)}%`), numeric: true, cellClass: (r) => useClass(r.check.usePct) },
    { label: "Max Support Reaction", value: (r) => (r.pos.supportsMm.length ? kgText(r.check.maxReactionKg) : ""), numeric: true },
    {
      label: "Support Capacity (kg)",
      value: (r) => (r.pos.supportCapacityKg > 0 ? r.pos.supportCapacityKg : ""),
      numeric: true,
      edit: (r, text) => editLimit(r, text, (i, kg) => ({ ...i, supportCapacityKg: kg }), redraw),
    },
    { label: "Status", value: (r) => r.check.status, cellClass: (r) => (r.check.level === "bad" ? "th-bad" : r.check.level === "unset" ? "th-warn" : undefined) },
  ];
}

/** What a truss or pipe is called: its name, else "Truss 2" by its place among the ones with none. */
function memberName(m: MemberCheck["member"], members: readonly MemberCheck[]): string {
  if (m.name) return m.name;
  const same = members.filter((x) => !x.member.name && x.member.kind === m.kind);
  return `${m.kind === "pipe" ? "Pipe" : "Truss"} ${same.findIndex((x) => x.member.id === m.id) + 1}`;
}

/** The drawn trusses and pipes: what hangs on each, its hoists and its status. */
function memberColumns(members: readonly MemberCheck[]): Column<MemberCheck>[] {
  return [
    { label: "Truss or Pipe", value: (m) => memberName(m.member, members) },
    { label: "Length", value: (m) => lengthText(m.member.lengthMm), numeric: true },
    { label: "Hung", value: (m) => kgText(m.hungKg), numeric: true },
    { label: "Total", value: (m) => kgText(m.totalKg), numeric: true },
    { label: "Hoists", value: (m) => m.hoists.length, numeric: true },
    { label: "Biggest Moment", value: (m) => (m.beam ? momentText(m.maxMomentKgM) : ""), numeric: true },
    { label: "Biggest Shear", value: (m) => (m.beam ? kgText(m.maxShearKg) : ""), numeric: true },
    { label: "Status", value: (m) => m.status, cellClass: (m) => (m.level === "bad" ? "th-bad" : m.level === "unset" ? "th-warn" : undefined) },
  ];
}

/** One hoist as the Hoist Loads tab lists it: its member's, or one on no member. */
interface HoistRow {
  readonly id: string;
  readonly hoistId: string;
  readonly at: Pt;
  readonly memberId: string | null;
  readonly holds: string;
  readonly reactionKg: number | null;
  readonly ownKg: number;
  readonly totalKg: number | null;
  readonly capacityKg: number;
  readonly usePct: number | null;
  readonly status: string;
  readonly level: "ok" | "unset" | "bad";
}

/** A hoist's status words: lifts off, over, no capacity, or OK. */
function hoistStatus(hoist: HoistOn, label: string): { status: string; level: HoistRow["level"] } {
  if (hoist.lifts) return { status: `${label} lifts off`, level: "bad" };
  if (hoist.overKg > 0) return { status: `${label} over by ${unitWords(hoist.overKg)}`, level: "bad" };
  if (hoist.capacityKg <= 0) return { status: "No capacity set", level: "unset" };
  return { status: "OK", level: "ok" };
}

/** Every hoist, on its member in order and then the ones on no member. */
function hoistRowsOf(check: RigCheck): HoistRow[] {
  const onMembers = check.members.flatMap((m) =>
    m.hoists.map((hoist, i): HoistRow => {
      const label = hoist.hoistId || `Hoist ${i + 1}`;
      const s = !m.member.straight ? { status: "Bent: total only", level: "unset" as const } : hoistStatus(hoist, label);
      return {
        id: hoist.id,
        hoistId: label,
        at: hoist.at,
        memberId: m.member.id,
        holds: memberName(m.member, check.members),
        reactionKg: hoist.reactionKg,
        ownKg: hoist.ownKg,
        totalKg: hoist.totalKg,
        capacityKg: hoist.capacityKg,
        usePct: hoist.usePct,
        status: s.status,
        level: s.level,
      };
    }),
  );
  const loose = check.unassignedHoists.map(
    (hoist: RigHoist): HoistRow => ({
      id: hoist.id,
      hoistId: hoist.hoistId,
      at: hoist.at,
      memberId: null,
      holds: "",
      reactionKg: null,
      ownKg: hoist.ownKg,
      totalKg: null,
      capacityKg: hoist.capacityKg,
      usePct: null,
      status: "Not on a truss or pipe",
      level: "unset",
    }),
  );
  return [...onMembers, ...loose];
}

/** Where a hoist is: from the stage origin once there is one ("1.20 m SL · 3.00 m US"), else from the drawing's. */
function placeText(at: Pt): string {
  const units = store.session?.doc.info.units;
  return hasStageFrame() ? stageHint(at) : `${formatLength(at.x, units)}, ${formatLength(at.y, units)}`;
}

function hoistColumns(): Column<HoistRow>[] {
  return [
    { label: "ID", value: (r) => r.hoistId },
    { label: "Place", value: (r) => placeText(r.at) },
    { label: "Holds", value: (r) => r.holds },
    { label: "Load", value: (r) => (r.reactionKg === null ? "" : kgText(r.reactionKg)), numeric: true },
    { label: "Own Weight", value: (r) => kgText(r.ownKg), numeric: true },
    { label: "Total on Point", value: (r) => (r.totalKg === null ? "" : kgText(r.totalKg)), numeric: true },
    { label: "Capacity", value: (r) => (r.capacityKg > 0 ? kgText(r.capacityKg) : ""), numeric: true },
    { label: "Use %", value: (r) => (r.usePct === null ? "" : `${Math.round(r.usePct)}%`), numeric: true, cellClass: (r) => useClass(r.usePct) },
    { label: "Status", value: (r) => r.status, cellClass: (r) => (r.level === "bad" ? "th-bad" : r.level === "unset" ? "th-warn" : undefined) },
  ];
}

/** The Hoist Loads worksheet: the same columns, in the drawing's units, under the planning note. */
function hoistSheet(rows: readonly HoistRow[]): NewWorksheet {
  const u = imperial() ? "lb" : "kg";
  const k = (kg: number): number => (imperial() ? kg * LB_PER_KG : kg);
  const bold = (value: string, align?: NewSheetCell["align"]): NewSheetCell => ({ value, bold: true, align });
  const figure = (kg: number): NewSheetCell => ({ value: Math.round(k(kg) * 10) / 10, format: 0, accuracy: 1, align: "right" });
  const heads = [bold("ID"), bold("Place"), bold("Holds"), bold(`Load (${u})`, "right"), bold(`Own (${u})`, "right"), bold(`Total (${u})`, "right"), bold(`Capacity (${u})`, "right"), bold("Use %", "right"), bold("Status")];
  const body: (NewSheetCell | null)[][] = rows.map((r) => [
    { value: r.hoistId },
    { value: placeText(r.at) },
    r.holds ? { value: r.holds } : null,
    r.reactionKg === null ? null : figure(r.reactionKg),
    figure(r.ownKg),
    r.totalKg === null ? null : figure(r.totalKg),
    r.capacityKg > 0 ? figure(r.capacityKg) : null,
    r.usePct === null ? null : { value: Math.round(r.usePct), format: 0, accuracy: 0, align: "right" },
    { value: r.status },
  ]);
  const base = [50, 120, 90, 70, 70, 70, 70, 50, 130];
  const scale = SHEET_WIDTH_PT / base.reduce((s, w) => s + w, 0);
  return {
    name: "Hoist Loads",
    widths: base.map((w) => Math.round(w * scale)),
    rowHeight: 14,
    rows: [[{ value: "Hoist Loads", bold: true }], [{ value: CHECK_NOTE }], [], heads, ...body],
  };
}

/** Writes the Hoist Loads worksheet into the drawing, replacing one made before, as Generate Paperwork does. */
function addHoistSheet(rows: readonly HoistRow[]): void {
  const sheet = hoistSheet(rows);
  const made = attempt("Add Hoist Loads", (s) =>
    s.batch(() => {
      let name = sheet.name;
      const was = s.doc.resources().find((r) => r.kind === "worksheet" && r.name === name);
      if (was) {
        try {
          s.deleteWorksheet(was.index);
        } catch {
          // on a sheet: that one stays, and the new one takes the next free name
          name = freeName(name, new Set(s.doc.resources().map((r) => r.name)));
        }
      }
      s.createWorksheet({ ...sheet, name });
      return name;
    }),
  );
  if (!made) return;
  toast(`Hoist Loads: a worksheet in the Resource Manager (${made.value}).`, "info");
}

/** how wide a letter of the drawing's labels is, about, and the most rows its weights stack in */
const LETTER_W = 5.6;
const LABEL_ROWS = 4;

/**
 * The row each arrow's weight goes in, left to right: the lowest where it clears the one before it. Null when there is
 * no room in any (a truss packed with lights), and its arrow then stands without one.
 */
function labelRows(arrows: readonly { readonly at: number; readonly lines: readonly string[] }[]): (number | null)[] {
  const ends: number[] = [];
  return arrows.map(({ at, lines }) => {
    const half = (Math.max(...lines.map((line) => line.length)) * LETTER_W) / 2;
    for (let row = 0; row < LABEL_ROWS; row++) {
      if (at - half < (ends[row] ?? -Infinity) + 4) continue;
      ends[row] = at + half;
      return row;
    }
    return null;
  });
}

/** The batten's drawing: instruments as arrows with their weight, hoists as triangles with their reactions, and
 *  any rigging loads (a point, or a band where a load is spread) with their weight. */
function battenSvg(
  pos: LoadPosition,
  reactionsKg: readonly number[],
  loads: readonly { readonly fromMm: number; readonly toMm: number; readonly kg: number }[] = [],
  hoistLabels: readonly string[] = [],
  ends: readonly [string, string] = ["SR", "SL"],
): SVGElement {
  const x = (mm: number): number => PLOT_LEFT + (mm / pos.lengthMm) * (PLOT_RIGHT - PLOT_LEFT);
  // the arrows' weights, in as many rows as keep them off one another
  const arrows = [
    ...pos.hangs.map((hang) => ({ at: x(hang.offsetMm), lines: weightLines(hang.fixture.weightKg) })),
    ...loads.filter((load) => x(load.toMm) - x(load.fromMm) < 1).map((load) => ({ at: x(load.fromMm), lines: weightLines(load.kg) })),
  ].sort((a, b) => a.at - b.at);
  const rows = labelRows(arrows);
  const rowH = (arrows[0]?.lines.length ?? 1) * 11;
  const extra = Math.max(0, ...rows.map((row) => row ?? 0)) * rowH;
  const beamY = 74 + extra;
  const svg = svgNode("svg", { viewBox: `0 0 ${VIEW_W} ${124 + extra}`, class: "loads-svg", role: "img", "aria-label": `${pos.name} batten` });
  svg.append(svgNode("line", { class: "loads-batten", x1: x(0), y1: beamY, x2: x(pos.lengthMm), y2: beamY }));
  svg.append(svgNode("text", { x: 4, y: beamY + 4 }, ends[0]), svgNode("text", { x: VIEW_W - 4, y: beamY + 4, "text-anchor": "end" }, ends[1]));
  arrows.forEach(({ at, lines }, n) => {
    const row = rows[n];
    svg.append(svgNode("line", { class: "loads-hang", x1: at, y1: beamY - 36, x2: at, y2: beamY - 4 }));
    svg.append(svgNode("polyline", { class: "loads-hang", points: `${at - 3},${beamY - 9} ${at},${beamY - 3} ${at + 3},${beamY - 9}` }));
    if (row === null) return;
    lines.forEach((line, i) => svg.append(svgNode("text", { x: at, y: beamY - 41 - row * rowH - (lines.length - 1 - i) * 11, "text-anchor": "middle" }, line)));
  });
  for (const load of loads) {
    const a = x(load.fromMm);
    const b = x(load.toMm);
    const lines = weightLines(load.kg);
    if (b - a < 1) continue;
    svg.append(svgNode("line", { class: "loads-hang", x1: a, y1: beamY - 14, x2: b, y2: beamY - 14 }));
    lines.forEach((line, i) => svg.append(svgNode("text", { x: (a + b) / 2, y: beamY - 20 - (lines.length - 1 - i) * 11, "text-anchor": "middle" }, line)));
  }
  pos.supportsMm.forEach((mm, i) => {
    const sx = x(mm);
    svg.append(svgNode("polygon", { class: "loads-hoist", points: `${sx - 7},${beamY + 10} ${sx + 7},${beamY + 10} ${sx},${beamY}` }));
    svg.append(svgNode("text", { x: sx, y: beamY + 24, "text-anchor": "middle" }, hoistLabels[i] ?? `Hoist ${i + 1}`));
    weightLines(reactionsKg[i] ?? 0).forEach((line, k) => svg.append(svgNode("text", { x: sx, y: beamY + 36 + k * 11, "text-anchor": "middle" }, line)));
  });
  return svg;
}

/** A graph along the batten: shear as steps (it jumps at a load or hoist), bending as a curve, with the peaks labelled. */
function chartSvg(title: string, unit: string, lengthMm: number, stations: readonly BeamStation[], pick: (s: BeamStation) => number, stepped: boolean, cls: string, k = 1): SVGElement {
  const top = 34;
  const bottom = 94;
  const x = (mm: number): number => PLOT_LEFT + (mm / lengthMm) * (PLOT_RIGHT - PLOT_LEFT);
  // k turns kg (or kg·m) into the drawing's units: both the curve and the step before each station
  const values = stations.map((s) => pick(s) * k);
  // where a load or hoist sits, the shear jumps from the value just before the station, so the range takes that too
  const before = stepped ? stations.map((s) => s.shearBeforeKg * k) : values;
  const hi = Math.max(0, ...values, ...before);
  const lo = Math.min(0, ...values, ...before);
  const span = hi - lo > 1e-9 ? hi - lo : 1;
  const y = (v: number): number => top + ((hi - v) / span) * (bottom - top);
  const svg = svgNode("svg", { viewBox: `0 0 ${VIEW_W} 120`, class: `loads-svg loads-chart ${cls}`, role: "img", "aria-label": title });
  svg.append(svgNode("text", { x: 4, y: 12 }, title));
  svg.append(svgNode("line", { class: "loads-zero", x1: PLOT_LEFT, y1: y(0), x2: PLOT_RIGHT, y2: y(0) }));
  if (stations.length === 0) return svg;
  const d = stations.map((s, i) => {
    const px = x(s.atMm);
    if (i === 0) return `M${px},${y(values[0])}`;
    return stepped ? `L${px},${y(before[i])} L${px},${y(values[i])}` : `L${px},${y(values[i])}`;
  });
  svg.append(svgNode("path", { class: "loads-line", d: d.join(" "), fill: "none" }));
  const place = (mm: number): string => (mm < PLOT_LEFT + 40 ? "start" : mm > PLOT_RIGHT - 40 ? "end" : "middle");
  const label = (i: number, at: number, text: string): void => svg.append(svgNode("text", { class: "loads-peak", x: x(stations[i].atMm), y: at, "text-anchor": place(stations[i].atMm) }, text));
  // the station of a peak: its value after the station, or the value just before it
  const stationOf = (v: number): number => (values.includes(v) ? values.indexOf(v) : before.indexOf(v));
  if (hi > 0.05) label(stationOf(hi), y(hi) - 5, `${hi.toFixed(1)} ${unit}`);
  if (lo < -0.05) label(stationOf(lo), y(lo) + 12, `${lo.toFixed(1)} ${unit}`);
  return svg;
}

/** The supports typed as "0, 4000 mm, 12'-0"": each a distance from the stage-right end, on the batten. */
function supportsOf(text: string, lengthMm: number): { supports: number[] } | { error: string } {
  const units = store.session?.doc.info.units;
  const out: number[] = [];
  for (const part of text.split(",").map((s) => s.trim()).filter((s) => s !== "")) {
    const mm = parseLength(part, units);
    if (mm === null) return { error: `"${part}" isn't a distance. Write it as 4000 mm or 13'-1", separated by commas.` };
    if (mm < 0 || mm > lengthMm) return { error: `${part} is off the batten, which runs from 0 to ${lengthText(lengthMm)}.` };
    if (out.some((v) => Math.abs(v - mm) < 1)) return { error: `Two hoists are at ${part}.` };
    out.push(mm);
  }
  return { supports: out.sort((a, b) => a - b) };
}

/** The hoist positions as text to type; a change of them is saved and the detail redrawn. Blank means the two ends. */
function supportsEditor(pos: LoadPosition, redraw: () => void): HTMLElement {
  const units = store.session?.doc.info.units;
  const label = !units || /milli/i.test(units) ? "Supports at (mm from SR end)" : "Supports at (from SR end)";
  const input = h("input", { cls: "loads-input loads-wide", value: pos.supportsMm.map((mm) => lengthText(mm)).join(", "), attrs: { type: "text" } });
  const error = noteLine("", "th-bad");
  error.hidden = true;
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") input.blur();
  });
  input.addEventListener("change", () => {
    const r = supportsOf(input.value, pos.lengthMm);
    if ("error" in r) {
      error.textContent = r.error;
      error.hidden = false;
      return;
    }
    saveInfo("Set Hoists", { ...infoOf(pos.name, infosNow()), supportsMm: r.supports });
    redraw();
  });
  return h("div", { cls: "loads-stack" }, h("label", { cls: "loads-field" }, h("span", { cls: "loads-label", text: label }), input), error);
}

/** The Detail of one position: its batten, hoists, shear and bending. */
function detailOf(row: Row, redraw: () => void, close: () => void): HTMLElement {
  const { pos, check } = row;
  const n = pos.hangs.length;
  const head = h("p", { cls: "loads-detail-head", text: `${pos.name}: ${n} instrument${n === 1 ? "" : "s"}` });
  const closeButton = h("button", { cls: "btn", text: "Close Detail", attrs: { type: "button" } });
  closeButton.addEventListener("click", () => close());
  if (pos.name === NO_POSITION) {
    return h("div", { cls: "loads-detail" }, head, noteLine("Give them a Position to check their hang."), closeButton);
  }
  const usage = check.usePct === null ? "" : ` ${kgText(check.totalKg)} of ${kgText(pos.capacityKg)}, ${Math.round(check.usePct)}% used.`;
  const status = h("p", { cls: check.level === "bad" ? "th-bad" : check.level === "unset" ? "th-warn" : undefined, text: `Status: ${check.status}.${usage}` });
  const hoistLines = pos.supportsMm.map((mm, i) => {
    const r = check.beam.reactionsKg[i] ?? 0;
    const pulls = r < -0.05 ? " (pulls down: it needs a hold-down)" : "";
    return h("li", { text: `Hoist ${i + 1} at ${lengthText(mm)}: ${kgText(r)}${pulls}` });
  });
  const notes: HTMLElement[] = [];
  if (check.beam.unstable) notes.push(noteLine("Hung from one hoist, which takes the whole weight."));
  if (pos.hangs.some((hang) => hang.offsetMm > pos.lengthMm)) notes.push(noteLine("Some instruments hang past the batten's end: make the length longer.", "th-bad"));
  const hoistCap = pos.supportCapacityKg > 0 ? `Each hoist may carry ${kgText(pos.supportCapacityKg)}.` : "No limit set for each hoist.";
  return h(
    "div",
    { cls: "loads-detail" },
    head,
    h("p", { text: `Instruments ${kgText(check.totalKg - check.pipeKg)}, pipe ${kgText(check.pipeKg)} over ${lengthText(pos.lengthMm)}, total ${kgText(check.totalKg)}. ${hoistCap}` }),
    status,
    battenSvg(pos, check.beam.reactionsKg),
    h("ul", { cls: "loads-hoists" }, ...hoistLines),
    supportsEditor(pos, redraw),
    ...notes,
    chartSvg("Shear (kg)", "kg", pos.lengthMm, check.beam.stations, (s) => s.shearKg, true, "loads-shear"),
    chartSvg("Bending moment (kg·m)", "kg·m", pos.lengthMm, check.beam.stations, (s) => s.momentKgM, false, "loads-moment"),
    h("p", { text: `Biggest bending moment ${check.beam.maxMomentKgM.toFixed(1)} kg·m; biggest shear ${check.beam.maxShearKg.toFixed(1)} kg.` }),
    closeButton,
  );
}

/** Which end of a drawn member is which on stage, "" when it runs up and down stage: it is drawn from its first point. */
function endsOf(path: readonly Pt[]): readonly [string, string] {
  const a = path[0];
  const b = path[path.length - 1];
  if (!a || !b) return ["", ""];
  const frame = stageFrame();
  const run = toStage(frame, b).across - toStage(frame, a).across;
  if (Math.abs(run) < Math.hypot(b.x - a.x, b.y - a.y) / 2) return ["", ""];
  return run > 0 ? ["SR", "SL"] : ["SL", "SR"];
}

/** The Detail of one drawn member: its instruments and rigging loads to scale, its hoists, shear and bending. */
function memberDetail(mc: MemberCheck, name: string, byId: ReadonlyMap<string, Fixture>, close: () => void): HTMLElement {
  const { member } = mc;
  const n = mc.devices.length;
  const head = h("p", { cls: "loads-detail-head", text: `${name}: ${n} instrument${n === 1 ? "" : "s"}, ${mc.hoists.length} hoist${mc.hoists.length === 1 ? "" : "s"}` });
  const closeButton = h("button", { cls: "btn", text: "Close Detail", attrs: { type: "button" } });
  closeButton.addEventListener("click", () => close());
  const hangs: Hang[] = mc.devices.flatMap((d) => {
    const fixture = byId.get(d.fixtureId);
    return fixture ? [{ fixture, offsetMm: d.alongMm }] : [];
  });
  const pos: LoadPosition = {
    name,
    hangs,
    instrumentKg: mc.hungKg,
    lengthMm: member.lengthMm,
    supportsMm: mc.hoists.map((hoist) => hoist.alongMm),
    capacityKg: 0,
    supportCapacityKg: 0,
  };
  const reactions = mc.hoists.map((hoist) => hoist.reactionKg ?? 0);
  const labels = mc.hoists.map((hoist, i) => hoist.hoistId || `Hoist ${i + 1}`);
  const hoistLines = mc.hoists.map((hoist, i) => {
    const at = lengthText(hoist.alongMm);
    if (hoist.reactionKg === null) return h("li", { text: `${labels[i]} at ${at}: not worked out` });
    const lift = hoist.lifts ? " (lifts off)" : "";
    return h("li", { text: `${labels[i]} at ${at} holds ${kgText(hoist.reactionKg)}${lift}` });
  });
  const notes: HTMLElement[] = [];
  if (mc.beam?.unstable) notes.push(noteLine("Hung from one hoist, which takes the whole weight."));
  if (!member.straight) notes.push(noteLine("It bends, so it is only weighed: the share on each hoist isn't worked out."));
  const status = h("p", { cls: mc.level === "bad" ? "th-bad" : mc.level === "unset" ? "th-warn" : undefined, text: `Status: ${mc.status}.` });
  const total = h("p", { text: `Hung ${kgText(mc.hungKg)}, its own ${kgText(mc.ownKg)} over ${lengthText(member.lengthMm)}, total ${kgText(mc.totalKg)}.` });
  // the charts read in the drawing's units: kg and kg·m, or lb and lb·ft in feet and inches
  const forceK = imperial() ? LB_PER_KG : 1;
  const momentK = imperial() ? LB_PER_KG * 3.28084 : 1;
  const charts: SVGElement[] = mc.beam
    ? [
        chartSvg(imperial() ? "Shear (lb)" : "Shear (kg)", imperial() ? "lb" : "kg", member.lengthMm, mc.beam.stations, (s) => s.shearKg, true, "loads-shear", forceK),
        chartSvg(imperial() ? "Bending moment (lb·ft)" : "Bending moment (kg·m)", imperial() ? "lb·ft" : "kg·m", member.lengthMm, mc.beam.stations, (s) => s.momentKgM, false, "loads-moment", momentK),
      ]
    : [];
  return h(
    "div",
    { cls: "loads-detail" },
    head,
    total,
    status,
    battenSvg(pos, reactions, mc.loads, labels, endsOf(member.path)),
    h("ul", { cls: "loads-hoists" }, ...hoistLines),
    ...notes,
    ...charts,
    mc.beam ? h("p", { text: `Biggest bending moment ${momentText(mc.maxMomentKgM)}; biggest shear ${kgText(mc.maxShearKg)}.` }) : h("span", {}),
    closeButton,
  );
}

let panel: OpenPanel | null = null;
let stopWatching: (() => void) | null = null;

/** Opens the Load Check window, or brings it forward when it's open. */
export function openLoadCheck(): void {
  startStageWasm();
  if (panel) {
    document.body.append(panel.element);
    return;
  }
  if (fixtures().length === 0 && rigging().members.length === 0) {
    toast("Draw a truss, a pipe or some lights first.", "info");
    return;
  }
  // the detail tabs, keyed "p:<position name>" or "m:<member id>"
  const details: string[] = [];
  let shown = "positions";
  const host = h("div", { cls: "loads-host" });
  const openDetail = (name: string): void => {
    const key = `p:${name}`;
    if (!details.includes(key)) details.push(key);
    shown = `detail:${key}`;
    redraw();
  };
  const openMember = (id: string): void => {
    const key = `m:${id}`;
    if (!details.includes(key)) details.push(key);
    shown = `detail:${key}`;
    setSelection([id]);
    redraw();
  };
  const closeDetail = (key: string): void => {
    const at = details.indexOf(key);
    if (at >= 0) details.splice(at, 1);
    shown = "positions";
    redraw();
  };
  const toolbar = h("div", { cls: "th-toolbar" });
  const redraw = (): void => {
    const check = checkNow();
    const rows = rowsNow(check.unassignedFixtures);
    const hoistRows = hoistRowsOf(check);
    const byId = new Map(fixtures().map((f) => [f.id, f] as const));
    const list: Tab[] = [
      {
        id: "positions",
        label: "Positions",
        build: () => {
          shown = "positions";
          const pane = h("div", { cls: "loads-pane" });
          if (check.members.length) pane.append(dataTable(memberColumns(check.members), () => check.members, { empty: "", onRow: (m) => openMember(m.member.id) }).element);
          if (rows.length || check.members.length === 0) pane.append(positionsTable(rows, openDetail, redraw));
          return pane;
        },
      },
    ];
    if (hoistRows.length) {
      list.push({
        id: "hoists",
        label: "Hoist Loads",
        build: () => {
          shown = "hoists";
          return hoistsPane(hoistRows);
        },
      });
    }
    for (const key of details) {
      const isMember = key.startsWith("m:");
      const id = key.slice(2);
      const member = isMember ? check.members.find((m) => m.member.id === id) : undefined;
      const row = isMember ? undefined : rows.find((r) => r.pos.name === id);
      const label = isMember ? `Detail: ${member ? memberName(member.member, check.members) : ""}` : `Detail: ${id}`;
      list.push({
        id: `detail:${key}`,
        label,
        build: () => {
          shown = `detail:${key}`;
          if (isMember) return member ? memberDetail(member, memberName(member.member, check.members), byId, () => closeDetail(key)) : h("p", { cls: "th-empty", text: "It isn't in the drawing now." });
          return row ? detailOf(row, redraw, () => closeDetail(key)) : h("p", { cls: "th-empty", text: "No instruments hang on this position now." });
        },
      });
    }
    host.replaceChildren(tabs(list, shown).element);
    // the typed pipe weight is for positions with no truss or pipe drawn
    toolbar.hidden = rows.length === 0 && check.members.length > 0;
  };

  const pipeInput = h("input", { cls: "loads-input loads-small", value: String(readShow<number>(PIPE_KEY, PIPE_KG_PER_M)), attrs: { type: "text", inputmode: "decimal", "aria-label": "Pipe weight, kg per m" } });
  pipeInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") pipeInput.blur();
  });
  pipeInput.addEventListener("change", () => {
    const kg = kgOf(pipeInput.value);
    if (kg === null || pipeInput.value.trim() === "") {
      toast("Enter the pipe's weight in kg per m, 0 or more.", "info");
      pipeInput.value = String(readShow<number>(PIPE_KEY, PIPE_KG_PER_M));
      return;
    }
    writeShow("Pipe Weight", PIPE_KEY, kg);
    redraw();
  });
  toolbar.append(
    h("label", { cls: "loads-field" }, h("span", { cls: "loads-label", text: "Pipe weight" }), pipeInput, h("span", { cls: "loads-unit", text: "kg per m" })),
    h("span", { cls: "loads-hint", text: "Schedule 40 pipe is about 3 kg per m. Click a position for its batten." }),
  );
  const body = h("div", { cls: "loads-body" }, toolbar, host, noteLine(CHECK_NOTE));

  const exportCsv = (): void => {
    // the tab in front: the hoists, or the trusses and pipes with the positions that have none drawn
    const check = checkNow();
    if (shown === "hoists") {
      downloadText("hoist-loads.csv", csvOf(hoistColumns(), hoistRowsOf(check)), "text/csv");
      return;
    }
    const rows = rowsNow(check.unassignedFixtures);
    const parts = [
      ...(check.members.length ? [csvOf(memberColumns(check.members), check.members)] : []),
      ...(rows.length || !check.members.length ? [csvOf(columnsFor(() => {}), rows)] : []),
    ];
    downloadText("load-check.csv", parts.join("\r\n"), "text/csv");
  };
  redraw();
  panel = openPanel({
    key: "loads.check",
    title: "Load Check",
    body,
    actions: [{ label: "Export CSV", run: exportCsv }],
    width: 1120,
    height: 720,
    onClose: () => {
      stopWatching?.();
      stopWatching = null;
      panel = null;
    },
  });
  stopWatching = watchDrawing(redraw);
}

function positionsTable(rows: readonly Row[], open: (name: string) => void, redraw: () => void): HTMLElement {
  return dataTable(columnsFor(redraw), () => rows, {
    empty: "No lighting instruments hang on a position yet.",
    onRow: (r) => open(r.pos.name),
  }).element;
}

/** The Hoist Loads tab: each hoist, with an Add to Drawing worksheet (Export CSV saves the tab in front). */
function hoistsPane(rows: readonly HoistRow[]): HTMLElement {
  const table = dataTable(hoistColumns(), () => rows, {
    empty: "No hoists on a truss.",
    onRow: (r) => {
      if (r.memberId) setSelection([r.memberId]);
    },
  }).element;
  const add = h("button", { cls: "btn", text: "Add to Drawing", attrs: { type: "button" } });
  add.addEventListener("click", () => addHoistSheet(rows));
  return h("div", { cls: "loads-pane" }, h("div", { cls: "th-toolbar" }, add), table);
}
