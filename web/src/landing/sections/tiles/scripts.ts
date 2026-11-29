// The scripts picture: a short Python script types itself out in an editor, then runs, and each pass
// of its loop draws one circle in the drawing below. The script is Rodeo's own example from the Run
// Script window, with the comments left out, and it uses only calls the scripting guide documents.
import { animate, clamp, easeInOut, easeOut, h, ramp, s, shifted } from "../../lib.ts";

const LOOP = 10;
const CPS = 36; // characters typed a second
const OVAL_LINE = 6; // the line that draws a circle, highlighted while it runs

// Each line as its pieces: the text and what kind of token it is (keyword, number, string, or the rest).
type Kind = "kw" | "num" | "str" | "";
const LINES: [string, Kind][][] = [
  [["import", "kw"], [" vs", ""]],
  [["s", ""], [" = vs.GetUnits()[", ""], ["3", "num"], ["] * ", ""], ["40", "num"]],
  [["r", ""], [" = s / ", ""], ["4", "num"]],
  [["vs.FillPat(", ""], ["0", "num"], [")", ""]],
  [["for", "kw"], [" i ", ""], ["in", "kw"], [" range(", ""], ["5", "num"], ["):", ""]],
  [["    x = i * s", ""]],
  [["    vs.Oval(x - r, r, x + r, -r)", ""]],
  [["vs.Message(", ""], ['"Drew 5 circles"', "str"], [")", ""]],
];

export function mount(el: HTMLElement): void {
  const art = el.querySelector<HTMLElement>(".tile-art");
  if (!art) return;

  // how many characters each line holds, and where each line starts in the typing (a line break is one step)
  const lens = LINES.map((line) => line.reduce((n, [text]) => n + text.length, 0));
  const starts: number[] = [];
  let total = 0;
  lens.forEach((n) => {
    starts.push(total);
    total += n + 1;
  });
  const runStart = 0.6 + total / CPS + 0.3;

  const spans: HTMLSpanElement[][] = [];
  const codes: HTMLSpanElement[] = [];
  const rows = LINES.map((line, i) => {
    const parts = line.map(([, kind]) => h("span", { class: kind ? `tl-sc-${kind}` : undefined, text: "" }));
    const code = h("span", { class: "tl-sc-code" }, ...parts);
    spans.push(parts);
    codes.push(code);
    return h("div", { class: "tl-sc-row" }, h("span", { class: "tl-sc-n", text: String(i + 1) }), code);
  });
  const editor = h("div", { class: "tl-sc-editor" }, ...rows);

  const caret = h("span", { class: "tl-sc-caret" });

  const circles = [0, 1, 2, 3, 4].map(() => s("circle", { class: "tl-sc-shape", r: 1, cx: 0, cy: 0, pathLength: 1 }));
  const shapes = s("svg", { class: "tl-sc-strip", "aria-hidden": "true" }, ...circles);
  const drawing = h("div", { class: "tl-sc-drawing" }, shapes);
  const box = h("div", { class: "tl-sc", "aria-hidden": "true" }, editor, drawing);
  art.append(box);

  let SW = 0;
  let SH = 0;
  // Places the five circles, centred, one spacing apart, for a drawing of w by hgt pixels.
  const layoutStrip = (w: number, hgt: number): void => {
    SW = w;
    SH = hgt;
    shapes.setAttribute("viewBox", `0 0 ${w} ${hgt}`);
    const spacing = (w - 40) / 4.5;
    const r = Math.min(spacing / 4, hgt * 0.3);
    circles.forEach((c, i) => {
      c.setAttribute("cx", String(w / 2 + (i - 2) * spacing));
      c.setAttribute("cy", String(hgt / 2));
      c.setAttribute("r", String(r));
    });
  };

  animate(art, (time) => {
    if (drawing.clientWidth !== SW || drawing.clientHeight !== SH) layoutStrip(drawing.clientWidth, drawing.clientHeight);
    const t = shifted(time, 2.2) % LOOP;
    // the picture fades in, holds, and fades out before the loop starts again
    box.style.opacity = (easeInOut(ramp(t, 0, 0.4)) * (1 - easeInOut(ramp(t, 8.9, 9.6)))).toFixed(3);

    // typing: the characters so far, spread over the lines and their tokens
    const count = clamp(Math.floor((t - 0.6) * CPS), 0, total);
    let current = 0;
    LINES.forEach((line, i) => {
      if (count >= starts[i]) current = i;
      const visible = clamp(count - starts[i], 0, lens[i]);
      let offset = 0;
      line.forEach(([text], j) => {
        const span = spans[i]?.[j];
        const shown = text.slice(0, clamp(visible - offset, 0, text.length));
        if (span && span.textContent !== shown) span.textContent = shown;
        offset += text.length;
      });
    });

    // the caret sits at the end of the line being typed, and blinks
    if (caret.parentNode !== codes[current]) codes[current]?.append(caret);
    caret.style.opacity = (0.25 + 0.75 * (0.5 + 0.5 * Math.cos(2 * Math.PI * t))).toFixed(3);

    // running: the line that draws highlights, and each pass draws one circle
    const running = t >= runStart && t < runStart + 2.6;
    rows[OVAL_LINE]?.classList.toggle("on", running);
    circles.forEach((c, i) => {
      const t0 = runStart + i * 0.5;
      const p = easeOut(ramp(t, t0, t0 + 0.45));
      c.style.strokeDashoffset = String(1 - p);
      c.style.opacity = p > 0 ? "1" : "0";
    });
  }, 8);
}
