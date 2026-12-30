// node-editor.ts's module loader: stylesheets, pictures and workers are empty, and Vite's import.meta.glob and
// import.meta.env are there and hold nothing.
export async function load(url, ctx, next) {
  if (/\.(css|svg|png|woff2?)(\?|$)|\?(url|raw|worker)/.test(url)) return { format: "module", source: 'export default ""', shortCircuit: true };
  const r = await next(url, ctx);
  if (!url.includes("/web/src/") || r.format !== "module") return r;
  const source = typeof r.source === "string" ? r.source : new TextDecoder().decode(r.source);
  return /import\.meta\.(glob|env)/.test(source) ? { ...r, source: `import.meta.glob = () => ({}); import.meta.env = {};${source}` } : r;
}
