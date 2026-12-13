// The sheets picture (the "Sheets that fill themselves" tile): a drawing sheet seen flat, with a plan in
// a viewport, a schedule of its doors, and a title block. Each door appears in turn; as it does, its row
// writes itself into the schedule and the door takes an accent outline for a moment.
import { animate, easeInOut, easeOut, easeSpring, ramp, s, shifted } from "../../lib.ts";
import { say } from "../../i18n/say.ts";

const LOOP = 10;
const INSET = 12; // the sheet's gap from the picture's edges
// The three doors. Plan units: the house is 100 by 70. hinge: the pivot; from and to: the swing's ends;
// r: its radius; sweep: the SVG arc direction; tag: where its label sits; box: the outline round it; t0: when it appears.
const DOORS = [
  { mark: "D1", size: "900 × 2100", t0: 0.8, hinge: [20, 0], from: [32, 0], to: [20, 12], r: 12, sweep: 1, tag: [26, -7], box: [18, -3, 34, 14] },
  { mark: "D2", size: "800 × 2100", t0: 2.8, hinge: [55, 12], from: [55, 22], to: [65, 12], r: 10, sweep: 0, tag: [44, 17], box: [53, 10, 67, 24] },
  { mark: "D3", size: "1 200 × 2100", t0: 4.8, hinge: [84, 70], from: [70, 70], to: [84, 56], r: 14, sweep: 1, tag: [77, 80], box: [68, 54, 86, 72] },
] as const;
// the walls as segments [x1, y1, x2, y2], with the three door openings left out
const WALLS: readonly (readonly [number, number, number, number])[] = [
  [0, 0, 20, 0],
  [32, 0, 100, 0],
  [100, 0, 100, 70],
  [100, 70, 84, 70],
  [70, 70, 0, 70],
  [0, 70, 0, 0],
  [55, 0, 55, 12],
  [55, 22, 55, 40],
  [55, 40, 100, 40],
];

interface Door {
  arc: SVGPathElement;
  leaf: SVGPathElement;
  tag: SVGGElement;
  tagAt: string;
  row: SVGGElement;
  rowBg: SVGRectElement;
  outline: SVGRectElement;
  t0: number;
}

export function mount(el: HTMLElement): void {
  const art = el.querySelector<HTMLElement>(".tile-art");
  if (!art) return;
  art.classList.add("tl-sh-art");

  const sheet = document.createElement("div");
  sheet.className = "tl-sh-sheet";
  const svg = s("svg", { class: "tl-sh-svg", "aria-hidden": "true" });
  sheet.append(svg);
  art.append(sheet);

  let W = 0;
  let H = 0;
  let doors: Door[] = [];
  let content: SVGGElement | null = null;

  // Draws the sheet with its plan, schedule and title block for a picture w by hgt pixels.
  const build = (w: number, hgt: number): void => {
    W = w;
    H = hgt;
    const sw = Math.round(W - 2 * INSET);
    const sh = Math.round(Math.min(H - 20, sw / 1.41));
    sheet.style.left = `${INSET}px`;
    sheet.style.top = `${Math.round((H - sh) / 2)}px`;
    sheet.style.width = `${sw}px`;
    sheet.style.height = `${sh}px`;
    svg.setAttribute("viewBox", `0 0 ${sw} ${sh}`);

    // the plan's viewport (left half), its scale, and the map from plan units to sheet pixels
    const vx0 = 12;
    const vy0 = 14;
    const vx1 = Math.round(0.47 * sw);
    const vy1 = sh - 38;
    const vw = vx1 - vx0;
    const vh = vy1 - vy0;
    const k = Math.min(vw / 112, vh / 104);
    const X = (x: number): number => vx0 + (vw - 112 * k) / 2 + (x + 8) * k;
    const Y = (y: number): number => vy0 + (vh - 104 * k) / 2 + (y + 14) * k;
    const p = (x: number, y: number): string => `${X(x).toFixed(2)} ${Y(y).toFixed(2)}`;

    // the schedule (right side) and the title block below it
    const tx = Math.round(0.52 * sw);
    const tw = sw - 12 - tx;
    const top = 16;
    const tbTop = sh - 46;
    const tbBottom = sh - 12;
    const tbMid = (tbTop + tbBottom) / 2;
    const tbSplit = tx + tw * 0.62;

    const built: Door[] = [];
    const doorParts: SVGElement[] = [];
    const rowParts: SVGElement[] = [];
    for (let i = 0; i < DOORS.length; i++) {
      const d = DOORS[i];
      if (!d) continue;
      const r = (d.r * k).toFixed(2);
      const arc = s("path", { class: "tl-sh-swing", pathLength: 1, d: `M${p(d.from[0], d.from[1])}A${r} ${r} 0 0 ${d.sweep} ${p(d.to[0], d.to[1])}` });
      const leaf = s("path", { class: "tl-sh-leaf", pathLength: 1, d: `M${p(d.hinge[0], d.hinge[1])}L${p(d.to[0], d.to[1])}` });
      const [bx0, by0, bx1, by1] = d.box;
      const outline = s("rect", {
        class: "tl-sh-outline",
        x: X(bx0).toFixed(2),
        y: Y(by0).toFixed(2),
        width: ((bx1 - bx0) * k).toFixed(2),
        height: ((by1 - by0) * k).toFixed(2),
        rx: 3,
      });
      const tagAt = `translate(${X(d.tag[0]).toFixed(2)} ${Y(d.tag[1]).toFixed(2)})`;
      const tag = s(
        "g",
        { class: "tl-sh-tag", transform: tagAt },
        s("rect", { class: "tl-sh-tagbox", x: -11, y: -7, width: 22, height: 14, rx: 4 }),
        s("text", { class: "tl-sh-tagtext", x: 0, y: 4, "text-anchor": "middle", text: d.mark }),
      );
      doorParts.push(arc, leaf, tag, outline);

      const rowTop = top + 41 + i * 22;
      const rowBg = s("rect", { class: "tl-sh-rowbg", x: tx, y: rowTop, width: tw, height: 20, rx: 3 });
      const row = s(
        "g",
        { class: "tl-sh-row" },
        s("text", { class: "tl-sh-text", x: tx + 6, y: rowTop + 14, text: d.mark }),
        s("text", { class: "tl-sh-text", x: tx + 30, y: rowTop + 14, text: d.size }),
      );
      rowParts.push(rowBg, row);
      built.push({ arc, leaf, tag, tagAt, row, rowBg, outline, t0: d.t0 });
    }

    const walls = s("path", {
      class: "tl-sh-wall",
      d: WALLS.map(([x1, y1, x2, y2]) => `M${p(x1, y1)}L${p(x2, y2)}`).join(""),
    });
    const drawing = s("g", {}, walls, ...doorParts);
    const schedule = s(
      "g",
      {},
      s("text", { class: "tl-sh-title", x: tx + 4, y: top + 11, text: say("Doors") }),
      s("text", { class: "tl-sh-head", x: tx + 6, y: top + 33, text: say("No") }),
      s("text", { class: "tl-sh-head", x: tx + 30, y: top + 33, text: say("Size") }),
      s("line", { class: "tl-sh-rule", x1: tx, y1: top + 39.5, x2: tx + tw, y2: top + 39.5 }),
      ...rowParts,
    );
    const titleBlock = s(
      "g",
      {},
      s("rect", { class: "tl-sh-frame", x: tx + 0.5, y: tbTop + 0.5, width: tw - 1, height: tbBottom - tbTop - 1 }),
      s("line", { class: "tl-sh-rule", x1: tx, y1: tbMid, x2: tx + tw, y2: tbMid }),
      s("line", { class: "tl-sh-rule", x1: tbSplit, y1: tbTop, x2: tbSplit, y2: tbBottom }),
      s("line", { class: "tl-sh-bar", x1: tx + 6, y1: tbTop + 9, x2: tx + 6 + tw * 0.4, y2: tbTop + 9 }),
      s("line", { class: "tl-sh-bar", x1: tx + 6, y1: tbMid + 9, x2: tx + 6 + tw * 0.26, y2: tbMid + 9 }),
      s("line", { class: "tl-sh-bar", x1: tbSplit + 6, y1: tbTop + 9, x2: tbSplit + 6 + tw * 0.25, y2: tbTop + 9 }),
      s("line", { class: "tl-sh-bar", x1: tbSplit + 6, y1: tbMid + 9, x2: tbSplit + 6 + tw * 0.3, y2: tbMid + 9 }),
    );
    // the doors and their rows fade out together at the end of the loop; the sheet stays
    content = s("g", {}, drawing, schedule);

    svg.replaceChildren(
      s("rect", { class: "tl-sh-frame", x: 6.5, y: 6.5, width: sw - 13, height: sh - 13, rx: 2 }),
      s("rect", { class: "tl-sh-frame", x: vx0, y: vy0, width: vw, height: vh }),
      s("text", { class: "tl-sh-note", x: vx0, y: vy1 + 14, text: "1:100" }),
      titleBlock,
      content,
    );
    doors = built;
  };

  animate(
    art,
    (time) => {
      if (art.clientWidth !== W || art.clientHeight !== H) build(art.clientWidth, art.clientHeight);
      if (!content || doors.length === 0) return;
      const t = shifted(time, 4.1) % LOOP;
      content.style.opacity = (1 - easeInOut(ramp(t, 8.4, 9.2))).toFixed(3);
      for (const d of doors) {
        // the swing draws round, the leaf follows, and the tag pops in
        d.arc.style.strokeDashoffset = (1 - easeInOut(ramp(t, d.t0, d.t0 + 0.7))).toFixed(3);
        d.leaf.style.strokeDashoffset = (1 - easeOut(ramp(t, d.t0 + 0.35, d.t0 + 0.8))).toFixed(3);
        const pop = Math.max(0, easeSpring(ramp(t, d.t0 + 0.5, d.t0 + 0.9)));
        d.tag.setAttribute("transform", `${d.tagAt} scale(${pop.toFixed(3)})`);
        // the row writes itself in; the row and its door are lit for a moment, then settle
        const rowAt = d.t0 + 0.9;
        const rowIn = easeOut(ramp(t, rowAt, rowAt + 0.5));
        d.row.style.opacity = rowIn.toFixed(3);
        d.row.setAttribute("transform", `translate(${((1 - rowIn) * -10).toFixed(2)} 0)`);
        const lit = easeOut(ramp(t, rowAt, rowAt + 0.3)) * (1 - easeInOut(ramp(t, rowAt + 1.2, rowAt + 1.9)));
        d.rowBg.style.opacity = lit.toFixed(3);
        d.outline.style.opacity = lit.toFixed(3);
      }
    },
    8,
  );
}
