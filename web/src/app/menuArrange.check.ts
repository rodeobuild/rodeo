// Checks how Rodeo's menus are arranged, under Node. Run from web/:
//   npx tsx src/app/menuArrange.check.ts
// The menus here are made up, with the titles and a few of the rows the real ones have: every row as
// built is shown once and only once, a row no line lists follows the row it followed as built, AEC
// shows as Building and Site, a submenu whose rows all moved away is left out, and each moved row's
// shown path is told. The real menus need the editor: in the browser's console,
//   arrangeDefault(allMenus()).unlisted   lists what follows its neighbours.

import type { Item, Row } from "./menu.ts";

// menu.ts reads the browser's name and its window as it loads
const g = globalThis as { navigator?: unknown; matchMedia?: unknown };
g.navigator ??= { userAgent: "node" };
const { arrangeDefault } = await import("./menuArrange.ts");
const { isHeading } = await import("./menu.ts");

let failures = 0;
function check(ok: boolean, what: string): void {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) failures++;
}

const row = (label: string, items?: Row[]): Item => ({ label, ...(items ? { items } : { run: () => {} }) });
const built = [
  { title: "File", rows: [row("New"), row("Open…"), row("Open Recent"), row("Open from Somewhere New…"), "-", row("Save"), row("Import", [row("Import DXF…"), row("Import OBJ…"), row("Import Brand New Format…")]), row("Quit Rodeo")] as Row[] },
  { title: "Edit", rows: [row("Undo"), "-", row("Preferences…")] as Row[] },
  { title: "View", rows: [row("Zoom In"), row("Show Grid"), row("A New View Row")] as Row[] },
  { title: "AEC", rows: [row("Create Roof…"), row("Terrain", [row("Update Site Model")]), row("Wall Types…"), row("A New AEC Row")] as Row[] },
  { title: "Tools", rows: [row("Organization…"), row("Plug-ins", [row("Run Script…"), row("Plug-in Manager…")]), row("Voice Commands…")] as Row[] },
  { title: "Plug-ins", rows: [row("Install Plug-in…")] as Row[] },
  { title: "A Feature's Menu", rows: [row("Its Row")] as Row[] },
  { title: "Window", rows: [row("Home Screen"), row("File X-ray…"), row("Visibility Grid…")] as Row[] },
  { title: "Help", rows: [row("User Guide")] as Row[] },
];

const { menus, shown, unlisted } = arrangeDefault(built);
const flat = (rows: readonly Row[], at: string): string[] =>
  rows.flatMap((r): string[] => {
    if (r === "-" || isHeading(r)) return [];
    const path = `${at} › ${r.label}`;
    return r.items && typeof r.items !== "function" ? flat(r.items, path) : [path];
  });
const leaves = (list: readonly { title: string; rows: readonly Row[] }[]): string[] => list.flatMap((m) => flat(m.rows, m.title));
const labels = (paths: string[]): string[] => paths.map((p) => p.split(" › ").at(-1)!).sort();
const titles = menus.map((m) => m.title);
const at = (title: string): string[] => flat(menus.find((m) => m.title === title)?.rows ?? [], title);

check(JSON.stringify(labels(leaves(built))) === JSON.stringify(labels(leaves(menus))), "every command as built is shown once");
check(!titles.includes("AEC") && titles.includes("Building") && titles.includes("Site"), "AEC shows as Building and Site");
check(at("Site").includes("Site › Terrain › Update Site Model"), "Terrain is in Site");
check(at("Building").includes("Building › A New AEC Row"), "an AEC row no line lists is in Building");
check(shown.get("AEC › Terrain › Update Site Model") === "Site › Terrain › Update Site Model", "a moved row's shown path is told");
const file = at("File");
check(file.indexOf("File › Open from Somewhere New…") === file.indexOf("File › Open Recent") + 1, "a row no line lists follows the row it followed as built");
check(at("File").includes("File › Import › Import Brand New Format…"), "a row of an arranged submenu that no line lists stays in it");
check(at("View").at(-1) === "View › A New View Row" || at("View").includes("View › A New View Row"), "a View row no line lists stays in View");
check(at("Plug-ins").includes("Plug-ins › Run Script…") && !at("Tools").some((p) => p.startsWith("Tools › Plug-ins")), "a submenu whose rows all moved away is left out");
check(at("Tools").includes("Tools › File X-ray…") && at("View").includes("View › Visibility Grid…"), "a row listed in another menu shows there");
check(titles.indexOf("A Feature's Menu") === titles.indexOf("Window") - 1, "a menu the arrangement does not know shows as built, before Window");
check(unlisted.includes("File › Open from Somewhere New…") && !unlisted.includes("File › New"), "the rows no line lists are told");
check(titles[0] === "File" && titles.at(-1) === "Help", "File first, Help last");
const view = menus.find((m) => m.title === "View")!;
check(view.columns === 3 && view.rows.some((r) => isHeading(r) && r.label === "Zoom"), "View is in columns under headings");
check(!view.rows.some((r, i) => isHeading(r) && (i === view.rows.length - 1 || isHeading(view.rows[i + 1]))), "no heading is left over nothing");

if (failures) {
  console.error(`${failures} failed`);
  process.exit(1);
}
console.log("all passed");
