// A colour typed into the colour popover's search box: "#e9c46a", "e9c46a", "#fa0" or "FA0" is a colour to use,
// not only text to search the palette by. Returns it as lower-case "#rrggbb", or null when the text is not a hex colour.
export function typedHex(text: string): string | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(text.trim());
  if (!m) return null;
  const d = m[1].toLowerCase();
  return d.length === 3 ? `#${d[0]}${d[0]}${d[1]}${d[1]}${d[2]}${d[2]}` : `#${d}`;
}
