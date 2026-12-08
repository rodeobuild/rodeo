// ISO 10303-21, the text form STEP and IFC files are written in ("STEP physical file"): what its writers share.

/** A STEP string: quotes doubled, backslashes escaped, anything past ASCII as \X2\ hex (\X4\ past the Basic Multilingual Plane). */
export function stepString(s: string): string {
  let out = "";
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (ch === "'") out += "''";
    else if (ch === "\\") out += "\\\\";
    else if (c >= 0x20 && c < 0x7f) out += ch;
    else if (c <= 0xffff) out += `\\X2\\${c.toString(16).toUpperCase().padStart(4, "0")}\\X0\\`;
    else out += `\\X4\\${c.toString(16).toUpperCase().padStart(8, "0")}\\X0\\`;
  }
  return `'${out}'`;
}
