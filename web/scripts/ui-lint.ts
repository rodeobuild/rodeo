// The layout lint: opens the editor in a real browser, walks its screens (the bars round the drawing,
// every tool's Mode bar, every palette, every menu, every dialog a menu command opens) and measures
// what is drawn. It reports the faults a ruler finds and an eye only senses: a control further from
// its bar's end than from its top, two bars a few pixels out of line, a row whose buttons are not one
// height, uneven gaps, a rule closer to one neighbour than the other, text cut off with no ellipsis.
//
//   npx tsx scripts/ui-lint.ts [--url http://localhost:5173] [--device desktop|laptop|tablet|phone|all]
//                              [--scenes shell,tools,palettes,menus,dialogs] [--only <text in a name>]
//                              [--look <id>] [--out <folder>] [--shots] [--max <n per rule>]
//
// It needs the dev server running (npm run dev) and Playwright, which is not one of this package's
// dependencies: install it once with `npm i -g playwright && npx playwright install chromium`.
// It exits 1 when it finds an error-level fault. docs/DESIGN.md ("Spacing that measures") has the rules.

import { execSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

interface Page {
  goto(url: string, o?: object): Promise<unknown>;
  evaluate(code: string): Promise<unknown>;
  waitForSelector(sel: string, o?: object): Promise<unknown>;
  waitForTimeout(ms: number): Promise<void>;
  click(sel: string, o?: object): Promise<void>;
  screenshot(o: object): Promise<unknown>;
  routeWebSocket(re: RegExp, fn: () => void): Promise<void>;
  addInitScript(code: string): Promise<void>;
  on(ev: string, fn: (a: { dismiss?: () => Promise<void>; message?: string }) => void): void;
  close(): Promise<void>;
  keyboard: { press(key: string): Promise<void> };
  mouse: { click(x: number, y: number): Promise<void>; move(x: number, y: number): Promise<void> };
}
interface Browser {
  newPage(o: object): Promise<Page>;
  close(): Promise<void>;
}

/** One fault: where, what, and the numbers. */
interface Finding {
  rule: string;
  level: "error" | "warn" | "info";
  sel: string;
  detail: string;
  box: [number, number, number, number];
}

const args = process.argv.slice(2);
const flag = (name: string, fallback: string): string => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : fallback;
};
const url = flag("url", "http://localhost:5173");
const outDir = flag("out", "");
const only = flag("only", "").toLowerCase();
const look = flag("look", "");
const maxPerRule = Number(flag("max", "40"));
const wantShots = args.includes("--shots");
const scenes = flag("scenes", "shell,tools,palettes,menus").split(",");
const DEVICES: Record<string, object> = {
  desktop: { viewport: { width: 1560, height: 900 } },
  laptop: { viewport: { width: 1280, height: 720 } },
  tablet: { viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true },
  phone: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true },
};
const deviceArg = flag("device", "desktop");
const devices = deviceArg === "all" ? Object.keys(DEVICES) : deviceArg.split(",");

/** Playwright from the global install: this package does not depend on it. */
function playwright(): { chromium: { launch(o: object): Promise<Browser> } } {
  const globalRoot = execSync("npm root -g", { encoding: "utf8" }).trim();
  try {
    return createRequire(join(globalRoot, "x.js"))("playwright") as { chromium: { launch(o: object): Promise<Browser> } };
  } catch {
    console.error("Playwright is not installed: npm i -g playwright && npx playwright install chromium");
    process.exit(2);
  }
}

/**
 * What the page gets: __lint.run(rootSelector?) measures the page (or what the selector matches) and
 * returns the findings; __lint.app reaches the editor (its tools, palettes and menu commands).
 */
const IN_PAGE = String.raw`(async () => {
  const find = (p) => performance.getEntriesByType("resource").map((e) => e.name).find((n) => new RegExp(p.replace(/[.]/g, "\\.") + "(\\?|$)").test(n));
  const { appContext } = await import(find("/src/app/ext.ts"));
  const { allMenus } = await import(find("/src/app/menubar.ts"));
  const { allTools } = await import(find("/src/app/toolbar.ts"));
  const coarse = matchMedia("(pointer: coarse)").matches;

  const rect = (e) => e.getBoundingClientRect();
  const r1 = (n) => Math.round(n * 10) / 10;
  const alpha = (c) => { const m = /rgba?\(([^)]+)\)/.exec(c); if (!m) return c === "transparent" ? 0 : 1; const p = m[1].split(/[,/ ]+/).filter(Boolean); return p.length > 3 ? parseFloat(p[3]) : 1; };
  const vis = (e) => {
    if (!(e instanceof Element)) return false;
    const b = rect(e);
    if (b.width < 0.5 || b.height < 0.5) return false;
    if (b.right < 0 || b.bottom < 0 || b.left > innerWidth || b.top > innerHeight) return false;
    const c = getComputedStyle(e);
    if (c.visibility !== "visible" || c.display === "none" || parseFloat(c.opacity) < 0.05) return false;
    return e.checkVisibility ? e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) : true;
  };
  const sel = (e) => {
    const one = (x) => x.tagName.toLowerCase() + (x.id ? "#" + x.id : "") + (typeof x.className === "string" && x.className.trim() ? "." + x.className.trim().split(/\s+/).slice(0, 3).join(".") : "");
    const parts = [];
    for (let x = e, i = 0; x && x !== document.body && i < 3; x = x.parentElement, i++) { parts.unshift(one(x)); if (x.id) break; }
    return parts.join(" > ");
  };
  const words = (e) => (e.textContent || "").replace(/\s+/g, " ").trim();
  const pressable = (e) => {
    const t = e.tagName;
    if (t === "BUTTON" || t === "SELECT" || t === "TEXTAREA" || t === "SUMMARY") return true;
    if (t === "INPUT") return e.type !== "hidden";
    if (t === "A") return e.hasAttribute("href");
    if (t === "LABEL") return !!e.querySelector("input");
    const role = e.getAttribute("role");
    return role === "button" || role === "tab" || role === "menuitem" || role === "switch" || role === "option" || role === "menuitemcheckbox" || role === "menuitemradio";
  };
  const iconOnly = (e) => pressable(e) && e.tagName !== "SELECT" && e.tagName !== "INPUT" && e.tagName !== "TEXTAREA" && words(e) === "" && !!e.querySelector("svg, img, [data-icon]");
  const painted = (e) => { const c = getComputedStyle(e); return alpha(c.backgroundColor) > 0.03 || c.backgroundImage !== "none" || (parseFloat(c.borderTopWidth) > 0 && alpha(c.borderTopColor) > 0.03) || (parseFloat(c.borderLeftWidth) > 0 && alpha(c.borderLeftColor) > 0.03) || c.boxShadow !== "none"; };
  const isSep = (e) => { const b = rect(e); const cls = typeof e.className === "string" ? e.className : ""; return e.getAttribute("role") === "separator" || /(^|[-_ ])sep(arator)?($|[-_ ])/.test(cls) || (b.width <= 2 && b.height >= 6 && !e.firstElementChild && words(e) === ""); };
  /** the visible children that share the tallest row of a container, left to right */
  const rowOf = (e) => {
    const kids = [...e.children].filter((k) => vis(k) && getComputedStyle(k).position !== "absolute" && getComputedStyle(k).position !== "fixed");
    if (kids.length < 1) return [];
    const mid = (k) => { const b = rect(k); return (b.top + b.bottom) / 2; };
    const er = rect(e);
    const line = kids.filter((k) => Math.abs(mid(k) - (er.top + er.bottom) / 2) <= Math.max(6, er.height * 0.3));
    return line.sort((a, b) => rect(a).left - rect(b).left);
  };
  const isRow = (e) => { const c = getComputedStyle(e); if (c.display.includes("flex")) return !c.flexDirection.startsWith("column"); return c.display.includes("grid") || c.display === "block" || c.display === "inline-block"; };
  const scrolls = (e) => { const c = getComputedStyle(e); return /auto|scroll/.test(c.overflowX) && e.scrollWidth > e.clientWidth + 1; };

  /** the bars and chips that must share one height (docs/DESIGN.md) */
  const BARS = "#viewbar > .pill, #modebar, #snapbar, .touch-quickbar, .voice-fab, .doc-tabs, .pane-chip, .databar, .qs-chip";
  /** the cards that float over the drawing's edges, and the tool row under them on a phone: their ends on one line */
  const CARDS = "#viewbar > .pill, #modebar, #snapbar, .touch-quickbar, .voice-fab, .tb-tools-wrap";

  function run(rootSelector) {
    const roots = rootSelector ? [...document.querySelectorAll(rootSelector)].filter(vis) : [document.body];
    const out = [];
    const seen = new Set();
    const add = (rule, level, e, detail) => {
      const key = rule + "|" + sel(e) + "|" + detail;
      if (seen.has(key)) return;
      seen.add(key);
      const b = rect(e);
      out.push({ rule, level, sel: sel(e), detail, box: [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)] });
    };
    const all = roots.flatMap((r) => [r, ...r.querySelectorAll("*")]).filter(vis);

    // ---- text: cut off with no ellipsis, shortened by one, wrapped a letter a line, under 11 px
    for (const root of roots) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const text = n.nodeValue.replace(/\s+/g, " ").trim();
        const p = n.parentElement;
        if (!text || !p || !vis(p) || p.closest("svg, canvas, script, style, [aria-hidden='true']")) continue;
        const range = document.createRange();
        range.selectNodeContents(n);
        const tr = range.getBoundingClientRect();
        if (tr.width < 1) continue;
        const pc = getComputedStyle(p);
        const size = parseFloat(pc.fontSize);
        if (size < 10.9 && !p.closest(".tool-key")) add("small-text", "warn", p, size + " px: " + JSON.stringify(text.slice(0, 40)));
        else if (![11, 12, 13, 15, 18, 24, 32].some((v) => Math.abs(v - size) < 0.3) && !p.closest(".tool-key, kbd, code, pre, .mono")) add("off-scale-text", "info", p, size + " px text (the scale is 11, 12, 13, 15, 18, 24, 32)");
        let clip = p;
        while (clip && clip !== document.documentElement && getComputedStyle(clip).overflowX === "visible") clip = clip.parentElement;
        if (clip && clip !== document.documentElement) {
          const cc = getComputedStyle(clip);
          const cr = rect(clip);
          const over = Math.max(tr.right - cr.right, cr.left - tr.left);
          if (over > 1.5 && !/auto|scroll/.test(cc.overflowX)) {
            if (cc.textOverflow === "ellipsis") add("ellipsis", "info", clip, "shortened by " + Math.round(over) + " px: " + JSON.stringify(text.slice(0, 60)));
            else add("clipped-text", "error", clip, "cut off by " + Math.round(over) + " px with no ellipsis: " + JSON.stringify(text.slice(0, 60)));
          }
        }
        const lh = parseFloat(pc.lineHeight) || size * 1.3;
        if (text.length >= 6 && tr.width < size * 2.2 && tr.height > lh * 2.6) add("letter-wrap", "error", p, "wraps to " + Math.round(tr.height / lh) + " lines in " + Math.round(tr.width) + " px: " + JSON.stringify(text.slice(0, 40)));
      }
    }

    for (const e of all) {
      const er = rect(e);
      const row = isRow(e) ? rowOf(e) : [];
      const bar = er.height <= 72 && row.length >= 1 && getComputedStyle(e).display !== "block";

      if (bar && row.length >= 2) {
        // ---- a row's controls: one height
        const sized = (k) => pressable(k) && !(k.tagName === "INPUT" && /^(range|checkbox|radio|color)$/.test(k.type)) && !k.matches(".tb-tool, .tb-tool *");
        const press = row.filter(sized);
        const hs = [...new Set(press.map((k) => Math.round(rect(k).height)))];
        if (press.length >= 2 && Math.max(...hs) - Math.min(...hs) > 1) add("row-heights", "error", e, "controls in one row are " + hs.sort((a, b) => a - b).join(" / ") + " px tall");

        // ---- gaps: the same between like neighbours, and either side of a rule
        const gaps = [];
        for (let i = 1; i < row.length; i++) {
          const a = row[i - 1], b = row[i];
          const g = r1(rect(b).left - rect(a).right);
          if (isSep(b) && i + 1 < row.length) {
            const after = r1(rect(row[i + 1]).left - rect(b).right);
            if (Math.abs(after - g) > 1) add("uneven-rule", "error", b, "a rule " + g + " px from the control before it and " + after + " px from the one after");
          }
          if (pressable(a) && pressable(b) && !isSep(a) && !isSep(b)) gaps.push(g);
        }
        const distinct = [...new Set(gaps.map((g) => Math.round(g)))];
        if (gaps.length >= 2 && Math.min(...gaps) > -1 && Math.max(...distinct) - Math.min(...distinct) > 1 && !scrolls(e)) add("uneven-gaps", "warn", e, "gaps between neighbouring controls: " + gaps.join(", ") + " px");
      }

      // ---- a bar's ends: a control as far from the end as from the top, and the two ends alike
      if (bar && painted(e) && !scrolls(e)) {
        const first = row[0], last = row[row.length - 1];
        const fr = rect(first), lr = rect(last);
        const L = r1(fr.left - er.left), R = r1(er.right - lr.right), T = r1(fr.top - er.top), B = r1(er.bottom - fr.bottom);
        const boxy = (k) => pressable(k) || painted(k);
        // room left over after the last control (a row that starts its controls and ends before its box does)
        // is not padding: only a gap that is the box's own padding, or a spread row's, is held to the rule
        const cs = getComputedStyle(e);
        const ownR = parseFloat(cs.paddingRight) + parseFloat(cs.borderRightWidth), ownL = parseFloat(cs.paddingLeft) + parseFloat(cs.borderLeftWidth);
        const endIsPadding = Math.abs(R - ownR) <= 1.5 || /between|end|right/.test(cs.justifyContent) || getComputedStyle(last).marginLeft === "auto";
        const startIsPadding = Math.abs(L - ownL) <= 1.5;
        if (boxy(first) && boxy(last) && L <= 20 && R <= 20 && Math.abs(L - R) > 1.5 && endIsPadding && startIsPadding && (iconOnly(first) === iconOnly(last))) add("uneven-ends", "error", e, "first control " + L + " px from the start, last " + R + " px from the end");
        if (iconOnly(first) && L <= 12 && Math.abs(T - B) <= 1.5 && Math.abs(L - T) > 2) add("end-vs-top", "error", e, "first control " + L + " px from the start but " + T + " px from the top");
        if (iconOnly(last) && R <= 12 && endIsPadding && Math.abs(R - r1(lr.top - er.top)) > 2 && Math.abs(r1(lr.top - er.top) - r1(er.bottom - lr.bottom)) <= 1.5) add("end-vs-top", "error", e, "last control " + R + " px from the end but " + r1(lr.top - er.top) + " px from the top");
        if (boxy(first) && Math.abs(T - B) > 1.5 && er.height - fr.height < 24 && !e.matches(".tb-tool")) add("off-centre", "error", e, "first control " + T + " px from the top and " + B + " px from the bottom");
      }

      // ---- stacked rows: starting and ending on one line
      const kids = [...e.children].filter((k) => vis(k) && getComputedStyle(k).position !== "absolute" && getComputedStyle(k).position !== "fixed");
      if (kids.length >= 3) {
        const stacked = kids.filter((k, i) => i === 0 || rect(k).top >= rect(kids[i - 1]).bottom - 1);
        if (stacked.length >= 3) {
          const modeOf = (vals) => vals.slice().sort((a, b) => vals.filter((v) => v === b).length - vals.filter((v) => v === a).length)[0];
          const mL = modeOf(stacked.map((k) => Math.round(rect(k).left))), mR = modeOf(stacked.map((k) => Math.round(rect(k).right)));
          for (const [edge, name] of [["left", "starts"], ["right", "ends"]]) {
            const at = stacked.map((k) => Math.round(rect(k)[edge]));
            const mode = edge === "left" ? mL : mR;
            stacked.forEach((k, i) => { if (isSep(k) || k.closest("svg")) return; const d = at[i] - mode; const centred = Math.abs((Math.round(rect(k).left) - mL) - (mR - Math.round(rect(k).right))) <= 1; if (d !== 0 && Math.abs(d) <= 5 && rect(k).width > 20 && !centred) add("row-out-of-line", "warn", k, name + " " + Math.abs(d) + " px " + (d > 0 === (edge === "left") ? "inside" : "outside") + " the rows round it"); });
          }
        }
      }

      // ---- a label parted from its field by a wrap
      if (getComputedStyle(e).flexWrap === "wrap" && kids.length >= 2) {
        for (let i = 1; i < kids.length; i++) {
          const a = kids[i - 1], b = kids[i];
          if (!pressable(a) && words(a).length > 0 && words(a).length < 24 && !a.querySelector("input, select, button") && (b.tagName === "INPUT" || b.tagName === "SELECT") && rect(b).top >= rect(a).bottom - 2 && rect(b).width < er.width * 0.8) add("label-parted", "error", a, "the label " + JSON.stringify(words(a)) + " ends a line and its field starts the next");
        }
      }

      // ---- sizes off the scale: a control's height, a corner, a text size that is no token's (docs/DESIGN.md)
      // not held to the scale: a label that wraps its field (the field is), a link in a line of text, a control
      // inside another (a tab's ×), a button whose words take two lines, the top bar's tool slots (an icon over its name)
      const wrapsField = e.tagName === "LABEL" && !!e.querySelector("select, textarea, input:not([type='checkbox']):not([type='radio'])");
      const inline = e.tagName === "A" && getComputedStyle(e).display === "inline";
      const nested = !!e.parentElement?.closest("button, [role='tab'], .doc-tab");
      if (pressable(e) && !wrapsField && !inline && !nested && !(e.tagName === "INPUT" && /^(range|checkbox|radio|color|file)$/.test(e.type)) && !e.closest("svg, .ovc, .tb-tool, .tb-tools-wrap, .menu-panel, canvas") && e.tagName !== "TEXTAREA" && er.height >= 14 && er.height <= 36 && er.width >= 14) {
        const h = Math.round(er.height);
        const ok = coarse ? [40, 44] : [20, 22, 24, 26, 28, 34];
        if (!ok.some((v) => Math.abs(v - er.height) <= 0.6) && !(coarse && h > 44)) add("off-scale-height", coarse ? "info" : "warn", e, h + " px tall (the scale is " + ok.join(", ") + ")");
      }
      if (painted(e) && !e.closest("svg, .ovc, canvas")) {
        const rad = parseFloat(getComputedStyle(e).borderTopLeftRadius);
        if (rad > 0 && rad < 40 && ![2, 3, 4, 6, 8, 12, 16].includes(Math.round(rad * 10) / 10) && Math.min(er.width, er.height) > rad * 2 + 1) add("off-scale-corner", "warn", e, rad + " px corners (the scale is 4, 6, 8, 12, 16)");
      }

      // ---- a finger's targets
      if (coarse && pressable(e) && !e.closest("label") && (er.height < 39.5 || er.width < 31.5) && er.width > 4 && !e.closest(".menu-dialog input[type='checkbox'], .menu-dialog input[type='radio']")) add("touch-size", "info", e, Math.round(er.width) + " × " + Math.round(er.height) + " px under a finger");

      // ---- out of the window
      if (pressable(e) && (er.right > innerWidth + 1 || er.left < -1) && !e.closest("[style*='overflow'], .tb-tools, .doc-tabs, .menu-panel")) { let sc = e.parentElement; let ok = false; while (sc && sc !== document.body) { if (/auto|scroll|hidden/.test(getComputedStyle(sc).overflowX)) { ok = true; break; } sc = sc.parentElement; } if (!ok) add("off-window", "error", e, "reaches " + Math.round(Math.max(er.right - innerWidth, -er.left)) + " px past the window's edge"); }
    }

    // ---- a dialog, menu or card: what is in it as far from its left edge as from its right
    for (const e of all) {
      // (a menu keeps a gutter for its ticks and icons at the start, so its sides are not held to this)
      if (!e.matches(".menu-dialog, dialog[open], [role='dialog'], .dock-flyout > .pal, .pal.floating, .voice-bubble, .fb-check") || !painted(e)) continue;
      const er = rect(e);
      if (er.width < 120 || er.height < 60) continue;
      let L = Infinity, R = Infinity;
      for (const k of e.querySelectorAll("*")) {
        if (!vis(k) || k.closest("svg") || getComputedStyle(k).position === "absolute") continue;
        const leaf = pressable(k) || (!k.firstElementChild && words(k) !== "");
        if (!leaf) continue;
        const kr = rect(k);
        if (kr.width > er.width * 0.97) continue;
        L = Math.min(L, kr.left - er.left); R = Math.min(R, er.right - kr.right);
      }
      if (L !== Infinity && R !== Infinity && L >= 0 && R >= 0 && Math.max(L, R) <= 40 && Math.abs(L - R) > 3) add("uneven-padding", "warn", e, "its content comes within " + r1(L) + " px of the left edge and " + r1(R) + " px of the right");
    }

    // ---- the bars and chips: one height
    const bars = [...document.querySelectorAll(BARS)].filter(vis).filter((b) => roots.some((r) => r.contains(b)));
    const groups = {};
    // the data bar with more fields than fit one line wraps to a second: that one is not held to the height
    const thick = (b) => Math.round(Math.min(rect(b).height, b.matches(".touch-quickbar") ? rect(b).width : Infinity));
    for (const b of bars) if (!(b.matches(".databar") && rect(b).height > 60)) (groups[thick(b)] ??= []).push(b);
    const heights = Object.keys(groups).map(Number).sort((a, b) => a - b);
    if (heights.length > 1 && heights[heights.length - 1] - heights[0] > 1) {
      const common = heights.slice().sort((a, b) => groups[b].length - groups[a].length)[0];
      for (const h of heights) if (Math.abs(h - common) > 1) for (const b of groups[h]) add("bar-heights", "error", b, h + " px tall where the other bars are " + common + " px");
    }

    // ---- cards over the drawing: on one line with their neighbours
    const floating = (b) => { const c = getComputedStyle(b); return parseFloat(c.borderTopLeftRadius) > 0 || c.position === "fixed"; };
    const cards = [...document.querySelectorAll(CARDS)].filter(vis).filter((b) => roots.some((r) => r.contains(b)) && floating(b));
    for (let i = 0; i < cards.length; i++) for (let j = i + 1; j < cards.length; j++) {
      const a = rect(cards[i]), b = rect(cards[j]);
      if (cards[i].contains(cards[j]) || cards[j].contains(cards[i])) continue;
      for (const edge of ["left", "right"]) { const d = Math.abs(a[edge] - b[edge]); if (d > 0.9 && d <= 12 && Math.abs(a.top - b.top) > 4) add("cards-out-of-line", "error", cards[j], "its " + edge + " edge is " + r1(d) + " px off " + sel(cards[i])); }
    }
    return out;
  }

  /** outlines what was found, for a picture */
  function mark(findings) {
    document.querySelectorAll(".__lint-mark").forEach((m) => m.remove());
    for (const f of findings) {
      if (f.level === "info") continue;
      const m = document.createElement("div");
      m.className = "__lint-mark";
      m.style.cssText = "position:fixed;z-index:2147483647;pointer-events:none;box-sizing:border-box;border:1.5px solid " + (f.level === "error" ? "#ff3b30" : "#ff9f0a") + ";left:" + f.box[0] + "px;top:" + f.box[1] + "px;width:" + f.box[2] + "px;height:" + f.box[3] + "px";
      document.body.append(m);
    }
  }

  const commands = () => {
    const out = [];
    const walk = (prefix, rows, depth) => { for (const row of rows) { if (row === "-" || !row) continue; const path = prefix + " › " + row.label; if (row.items) { if (depth < 4) { try { walk(path, typeof row.items === "function" ? row.items() : row.items, depth + 1); } catch {} } } else if (row.run) out.push({ path, row }); } };
    for (const m of allMenus()) walk(m.title, m.rows, 0);
    return out;
  };
  window.__lint = {
    run, mark,
    unmark() { document.querySelectorAll(".__lint-mark").forEach((m) => m.remove()); },
    tools: () => allTools().map((t) => ({ id: t.id, label: t.label ?? t.id })),
    setTool: (id) => appContext().setTool(id),
    palettes: () => appContext().palettes.list(),
    showPalette: (id) => appContext().palettes.show(id),
    menuTitles: () => allMenus().map((m) => m.title),
    dialogCommands: () => commands().filter((c) => /…$/.test(c.row.label)).map((c) => ({ path: c.path, enabled: !c.row.enabled || !!c.row.enabled() })),
    runCommand(path) { const c = commands().find((x) => x.path === path); if (!c) return "none"; if (c.row.enabled && !c.row.enabled()) return "disabled"; c.row.run(); return "ran"; },
    dialogs: () => [...document.querySelectorAll(".menu-dialog, dialog[open], [role='dialog']")].filter(vis).map((d) => { const b = rect(d); return { x: b.left, y: b.top, w: b.width, h: b.height, title: (d.querySelector("h1, h2, h3, .dialog-title, .menu-dialog-title")?.textContent || d.getAttribute("aria-label") || "").trim().slice(0, 60) }; }),
    show2d: () => appContext().show2d(),
    hasDoc: () => !document.querySelector("#stage").classList.contains("no-doc"),
  };
})()`;

/** Commands the dialogs scene leaves alone: they leave the page, the drawing or the account, or wait on a file. */
const SKIP_COMMAND = /^(File › (Open|Close|New|Revert|Save|Import|Print|Send|Publish|Share|Recover)|Window › (Home|Close)|Help › |.*(Sign (In|Out)|Delete Account|Work Like|Quit|Install…|Load…|Open…|Choose File|from File|Import))/;

const all: { scene: string; findings: Finding[] }[] = [];
/** what each device's walk reached, for the report's last lines */
const reached: Record<string, number> = {};
const count = (what: string): void => {
  reached[what] = (reached[what] ?? 0) + 1;
};
const say = (scene: string, findings: Finding[]): void => {
  if (findings.length) all.push({ scene, findings });
};

async function open(browser: Browser, device: string): Promise<Page> {
  const page = await browser.newPage({ ...DEVICES[device], deviceScaleFactor: 1, locale: "en-GB", colorScheme: "dark" });
  await page.routeWebSocket(/.*/, () => {});
  page.on("dialog", (d) => void d.dismiss?.());
  await page.addInitScript(`delete window.showOpenFilePicker; delete window.showSaveFilePicker; delete window.showDirectoryPicker; performance.setResourceTimingBufferSize(20000);${look ? ` localStorage.setItem("openvwx.look", ${JSON.stringify(look)});` : ""}`);
  await page.goto(url, { waitUntil: "load" });
  await page.waitForSelector("#welcome-new", { timeout: 60_000 });
  await page.click("#welcome-new");
  await page.waitForTimeout(1500);
  await page.evaluate(IN_PAGE);
  return page;
}

let shotCount = 0;
async function lint(page: Page, scene: string, root?: string, clip?: { x: number; y: number; width: number; height: number }): Promise<Finding[]> {
  if (only && !scene.toLowerCase().includes(only)) return [];
  const findings = (await page.evaluate(`__lint.run(${root ? JSON.stringify(root) : ""})`)) as Finding[];
  say(scene, findings);
  if (wantShots && outDir && findings.some((f) => f.level !== "info")) {
    await page.evaluate(`__lint.mark(${JSON.stringify(findings)})`);
    const name = `${String(++shotCount).padStart(3, "0")}-${scene.replace(/[^A-Za-z0-9]+/g, "-").slice(0, 70)}.png`;
    await page.screenshot({ path: join(outDir, name), ...(clip ? { clip } : {}) });
    await page.evaluate("__lint.unmark()");
  }
  return findings;
}

async function runDevice(browser: Browser, device: string): Promise<void> {
  let page = await open(browser, device);
  const narrow = device === "phone";
  if (scenes.includes("shell")) {
    await lint(page, `${device} · blank drawing`);
    await page.evaluate(`__lint.setTool("line")`);
    await page.mouse.move(300, 400);
    await page.waitForTimeout(250);
    await lint(page, `${device} · line tool`);
    await page.evaluate(`__lint.setTool("select")`);
    for (const [name, sel] of [["split view", ".seg-btn:has-text('Split')"], ["3D view", "#btn-3d"]] as const) {
      try {
        await page.click(sel, { timeout: 3000 });
        await page.waitForTimeout(1500);
        await lint(page, `${device} · ${name}`);
      } catch {
        /* the button is not in this layout */
      }
    }
    await page.evaluate("__lint.show2d()");
    await page.waitForTimeout(400);
  }
  if (scenes.includes("tools")) {
    const tools = (await page.evaluate("__lint.tools()")) as { id: string; label: string }[];
    for (const t of tools) {
      if (only && !`tool ${t.label} ${t.id}`.toLowerCase().includes(only)) continue;
      try {
        await page.evaluate(`__lint.setTool(${JSON.stringify(t.id)})`);
        await page.waitForTimeout(70);
        const f = (await page.evaluate(`__lint.run(".hud-bottom, #modebar")`)) as Finding[];
        count("tools");
        say(`${device} · tool ${t.label} (${t.id})`, f.filter((x) => x.rule !== "touch-size"));
      } catch {
        /* a tool that needs something this blank drawing has not */
      }
    }
    await page.evaluate(`__lint.setTool("select")`);
  }
  if (scenes.includes("palettes") && !narrow) {
    const pals = (await page.evaluate("__lint.palettes()")) as { id: string; title: string }[];
    for (const p of pals) {
      if (only && !`palette ${p.title} ${p.id}`.toLowerCase().includes(only)) continue;
      try {
        await page.evaluate(`__lint.showPalette(${JSON.stringify(p.id)})`);
        await page.waitForTimeout(350);
        count("palettes");
        await lint(page, `${device} · palette ${p.title}`, ".dock, .dock-float, .shelf");
      } catch {
        /* a palette that will not show here */
      }
    }
  }
  if (scenes.includes("menus")) {
    try {
      await page.click("#btn-menu", { timeout: 3000 });
      await page.waitForTimeout(300);
      await lint(page, `${device} · main menu`, ".menu-panel");
      const titles = (await page.evaluate("__lint.menuTitles()")) as string[];
      for (const title of titles) {
        const row = `.menu-panel .menu-label:text-is(${JSON.stringify(title)})`;
        try {
          await page.click(row, { timeout: 1200 });
          await page.waitForTimeout(220);
          count("menus");
          await lint(page, `${device} · menu ${title}`, ".menu-panel");
        } catch {
          /* not a row of the root panel here */
        }
      }
      for (let i = 0; i < 4; i++) await page.keyboard.press("Escape");
    } catch {
      /* no menu button in this layout */
    }
  }
  if (scenes.includes("dialogs")) {
    // something drawn and selected, so the commands that need a selection open their dialogs
    await page.evaluate(`__lint.setTool("rect")`).catch(() => {});
    await page.mouse.click(300, 300);
    await page.mouse.click(420, 380);
    await page.keyboard.press("Escape");
    await page.evaluate(`__lint.setTool("select")`).catch(() => {});
    await page.mouse.click(360, 300);
    const cmds = (await page.evaluate("__lint.dialogCommands()")) as { path: string; enabled: boolean }[];
    for (const c of cmds) {
      if (SKIP_COMMAND.test(c.path) || (only && !c.path.toLowerCase().includes(only))) continue;
      try {
        const res = await page.evaluate(`__lint.runCommand(${JSON.stringify(c.path)})`);
        count(res === "ran" ? "commands run" : "commands disabled here");
        if (res !== "ran") continue;
        await page.waitForTimeout(350);
        const boxes = (await page.evaluate("__lint.dialogs()")) as { x: number; y: number; w: number; h: number }[];
        if (boxes.length) {
          const b = boxes[boxes.length - 1];
          count("dialogs opened");
          if (args.includes("--list")) console.log(`dialog  ${c.path}`);
          await lint(page, `${device} · dialog ${c.path}`, ".menu-dialog, dialog[open], [role='dialog']", { x: Math.max(0, b.x - 8), y: Math.max(0, b.y - 8), width: b.w + 16, height: b.h + 16 });
        }
        for (let i = 0; i < 3; i++) {
          await page.keyboard.press("Escape");
          await page.waitForTimeout(80);
        }
        if (((await page.evaluate("__lint.dialogs()")) as unknown[]).length || !(await page.evaluate("__lint.hasDoc()"))) throw new Error("stuck");
      } catch {
        // a command that left the drawing or a dialog that will not close: start again from a fresh page
        await page.close().catch(() => {});
        page = await open(browser, device);
      }
    }
  }
  await page.close();
}

const browser = await playwright().chromium.launch({ headless: true, args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist"] });
if (outDir) mkdirSync(outDir, { recursive: true });
for (const device of devices) {
  if (!DEVICES[device]) {
    console.error(`no device "${device}": one of ${Object.keys(DEVICES).join(", ")}, or all`);
    process.exit(2);
  }
  await runDevice(browser, device);
}
await browser.close();

// ---- the report: by rule, each fault once with the scenes it shows in
const byRule = new Map<string, Map<string, { f: Finding; scenes: string[] }>>();
for (const { scene, findings } of all) {
  for (const f of findings) {
    const rule = byRule.get(f.rule) ?? new Map<string, { f: Finding; scenes: string[] }>();
    byRule.set(f.rule, rule);
    const key = `${f.sel}|${f.detail}`;
    const hit = rule.get(key) ?? { f, scenes: [] };
    rule.set(key, hit);
    hit.scenes.push(scene);
  }
}
const order = ["error", "warn", "info"];
let errors = 0;
for (const [rule, faults] of [...byRule].sort((a, b) => order.indexOf([...a[1].values()][0].f.level) - order.indexOf([...b[1].values()][0].f.level))) {
  const level = [...faults.values()][0].f.level;
  if (level === "error") errors += faults.size;
  console.log(`\n${level.toUpperCase()}  ${rule}  (${faults.size})`);
  for (const { f, scenes: where } of [...faults.values()].slice(0, maxPerRule)) {
    console.log(`  ${f.sel}\n      ${f.detail}\n      in: ${where.slice(0, 3).join("; ")}${where.length > 3 ? ` (+${where.length - 3} more)` : ""}`);
  }
  if (faults.size > maxPerRule) console.log(`  … ${faults.size - maxPerRule} more (--max ${faults.size})`);
}
if (outDir) writeFileSync(join(outDir, "findings.json"), JSON.stringify(all, null, 1));
console.log(`\nreached: ${Object.entries(reached).map(([k, v]) => `${v} ${k}`).join(", ") || "the shell"}`);
console.log(`${errors} error-level fault${errors === 1 ? "" : "s"} in ${all.length} scene${all.length === 1 ? "" : "s"} with findings${outDir ? `; ${join(outDir, "findings.json")}` : ""}`);
process.exit(errors ? 1 : 0);
