// Made-up people for the wall on the dev server, which has no API. None of them exist.

import type { SponsorWall } from "../platform/protocol.ts";

export function sampleWall(empty: boolean): SponsorWall {
  return {
    sponsor: null,
    logos: [],
    monthly: empty ? [] : ["Ana Ribeiro", "Tomasz W.", "Oak & Iron Joinery", "Priya N.", "Jonas", "Bea Castellano", "Lighting by Mo", "Kit Farrow", "Elin S.", "Marcus Adeyemi", "tinyarch"],
    once: empty ? [] : ["Dee", "Paulo M.", "Freya Lund", "A friend", "Sam Okoro", "Workshop 9", "Ines", "Callum R.", "Theo V.", "Marta", "J. Whitlock", "Aiko", "Dan P.", "Leila Haddad", "Bram", "Otis"],
    contact: "sponsor@example.com",
    donate: true,
  };
}
