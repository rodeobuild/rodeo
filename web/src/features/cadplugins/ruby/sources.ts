// Rodeo's own Ruby files (the SketchUp API in api/) as the editor gives them to Ruby: bundled as
// text in this module's chunk, fetched when the first SketchUp extension loads (page.ts imports this
// file then). Browser only: the checks read the same files from disk (rubyCheck.ts apiFiles).

const sources = import.meta.glob<string>("./api/*.rb", { query: "?raw", import: "default", eager: true });

/** /rodeo/boot.rb and /rodeo/api/*.rb, by path. */
export function apiFiles(): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  const names = Object.keys(sources).sort();
  for (const key of names) files[`/rodeo/api/${key.slice("./api/".length)}`] = String(sources[key]);
  files["/rodeo/boot.rb"] = `${names.map((key) => `require "/rodeo/api/${key.slice("./api/".length).replace(/\.rb$/, "")}"`).join("\n")}\n`;
  return Promise.resolve(files);
}
