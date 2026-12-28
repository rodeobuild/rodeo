// Which script a character is in, of those the PDF writer embeds a font for (pdfScripts.ts, which a program loads
// only when a drawing has one: this much is all the writer needs without them).

export type ScriptKey = "thai" | "hebrew" | "arabic" | "devanagari" | "georgian" | "armenian" | "emoji";

/** Each script's characters, as [from, to] pairs, and the name its font goes by in the file. */
const SCRIPTS: Readonly<Record<Exclude<ScriptKey, "emoji">, { name: string; ranges: readonly number[] }>> = {
  thai: { name: "NotoSansThai-Regular", ranges: [0x0e00, 0x0e7f] },
  hebrew: { name: "NotoSansHebrew-Regular", ranges: [0x0590, 0x05ff, 0xfb1d, 0xfb4f] },
  arabic: { name: "NotoSansArabic-Regular", ranges: [0x0600, 0x06ff, 0x0750, 0x077f, 0x0870, 0x08ff, 0xfb50, 0xfdff, 0xfe70, 0xfefc] },
  devanagari: { name: "NotoSansDevanagari-Regular", ranges: [0x0900, 0x097f, 0x1cd0, 0x1cff, 0xa8e0, 0xa8ff] },
  georgian: { name: "NotoSansGeorgian-Regular", ranges: [0x10a0, 0x10ff, 0x1c90, 0x1cbf, 0x2d00, 0x2d2f] },
  armenian: { name: "NotoSansArmenian-Regular", ranges: [0x0530, 0x058f, 0xfb13, 0xfb17] },
};

const EMOJI = /[\p{Extended_Pictographic}\p{Regional_Indicator}✓-✘]/u;

/** The name a script's font goes by in the file. */
export const scriptName = (key: ScriptKey): string => (key === "emoji" ? "NotoEmoji-Regular" : SCRIPTS[key].name);

/** The script whose font sets a character the writer's own fonts don't have, or null. */
export function scriptOf(u: number): ScriptKey | null {
  for (const [key, { ranges }] of Object.entries(SCRIPTS)) {
    for (let i = 0; i < ranges.length; i += 2) if (u >= ranges[i] && u <= ranges[i + 1]) return key as ScriptKey;
  }
  return EMOJI.test(String.fromCodePoint(u)) ? "emoji" : null;
}
