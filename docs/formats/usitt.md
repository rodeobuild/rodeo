# USITT ASCII lighting (.asc)

USITT ASCII is the plain-text exchange that lighting consoles and visualisers use for two things: the patch (which channel drives which dimmer or DMX address) and the cue list (the looks, their fade times and the channel levels in each). It is line based: a keyword and its values per line, with an `Ident` header, a `Manufacturer` and `Console` line, and `EndData` at the end. The name is the United States Institute for Theatre Technology's, and the format is published as an open convention, not an ISO or DIN standard; the survey has no entry for it and no copy of its text is in this repo. Rodeo writes two kinds of `.asc` file (the console patch, and the Looks cue list) and reads none.

| | |
|---|---|
| Kind | exchange |
| Extensions | `.asc` (the files Rodeo writes; the Lightwright exchange in the survey also lists `.txt`, not checked here) |
| Versions | [docs/VERSIONS.md](../VERSIONS.md) has no USITT row yet; the version Rodeo writes is the `Ident 3:0` header (see Versions) |
| Byte notes | none in FORMAT.md; the layout is from the code and its commit messages, not a spec text |
| Rodeo code | read: none. Write: `web/src/features/theatre/patch/usitt.ts` (`usittPatch`, `asciiPatch`, `patchText`, `wholeChannel`), `web/src/features/theatre/looks/cues.ts` (`cueListAsc`, `chanLines`, `cueChannels`), `web/src/features/theatre/patch/exchange.ts` (`exportUsitt`, `exportAsciiPatch`) |
| Checks | `web/src/features/theatre/patch/usitt.check.ts` (exact text of small patches, wrapping at 79 columns, Clear Patch, the dimmer sequence); `web/src/features/theatre/looks/cues.check.ts` (exact text of a cue list, Chan lines of 8, CRLF line ends) |
| References | none in the open-source survey as a USITT entry (`stage-interiors.json` has the Vectorworks Spotlight and Lightwright exchange; its L8 search returned "USITT ASCII material" with no repo). The keyword set above is from the author's knowledge of the convention, not a checked copy of it |
| Test files | none in the repo; the checks compare Rodeo's own text with text worked out by hand |
| Last swept | 2026-12-06 against `baa91b41` |

## Versions

The header is the only version marker the code writes. No USITT version row exists in docs/VERSIONS.md, so the table below lists what Rodeo writes and what is unknown.

| Version | Marker in the file | What changes from the version before | Ledger |
|---|---|---|---|
| USITT ASCII 3.0 (as Rodeo writes it) | `Ident 3:0` as the first line | unknown: the code doesn't say what 3.0 changed from earlier versions, and no earlier version was seen | 🟡 Rodeo writes the 3:0 header for both the patch and the cue list. Checked only against its own text in `usitt.check.ts` and `cues.check.ts`; no console has been tried |
| USITT ASCII versions read | none | none read: Rodeo has no `.asc` reader | ⬜ no import; a console's file is never opened |

## Ledger

Every line a USITT file can hold, from the top down. The Patch and Cue lines are the ones Rodeo writes; the rest are the keywords the convention names that Rodeo neither writes nor reads.

### Header and end

Code: `web/src/features/theatre/patch/usitt.ts` (`patchText`), `web/src/features/theatre/looks/cues.ts` (`cueListAsc`)

- [ ] 🟡 **Ident** — 3:0 as written — Rodeo: writes — the first line, `Ident 3:0`, the same in the patch and in the cue list. The meaning of "3:0" is the code's constant; read: none
- [ ] 🟡 **Manufacturer and Console** — as written — Rodeo: writes — `Manufacturer Rodeo` and `Console Rodeo`, constant strings after Ident. A console that matches on these is not checked
- [ ] 🟡 **EndData** — as written — Rodeo: writes — the last line of both files
- [ ] 🟡 **Line endings** — as written — Rodeo: writes — CRLF after every line, including the last; `cues.check.ts` checks there is no bare LF
- [ ] 🟡 **Line length** — as written — Rodeo: writes — Patch lines wrap before 80 columns (`LINE_LIMIT` 79, `usitt.check.ts`). Chan lines of the cue list are not length-checked: eight pairs of channels over four digits could pass 80 columns

### Patch

Code: `web/src/features/theatre/patch/usitt.ts` (`usittPatch`, `asciiPatch`, `patchText`, `wholeChannel`)

- [ ] 🟡 **Clear Patch** — as written — Rodeo: writes — written first when asked for: always by Stage > Export to Console (`usittPatch`), and when the File > Export > Export ASCII Patch question is answered Yes (`asciiPatch`). Read: none
- [ ] 🟡 **Patch line, channel and addresses** — as written — Rodeo: writes — `Patch 1 <channel> <address>@100 …`: the literal `1` after Patch (its meaning is not in the code), the channel (a whole number, 1 or more), then each absolute DMX address at full level. Several addresses on one channel share a line up to 79 columns; the same address is written once. Absolute address is (universe − 1) × 512 + address (universe 2 address 10 is 522)
- [ ] 🟡 **Patch from a dimmer, footprint in sequence** — as written — Rodeo: writes — `asciiPatch` (File > Export > Export ASCII Patch) starts each device at its Dimmer when that is a whole number, else at its absolute DMX address, and gives it one channel per footprint step: channel 6, dimmer 20, four channels gives 6 to 20, 7 to 21, 8 to 22 and 9 to 23
- [ ] 🟡 **Patch level** — as written — Rodeo: writes — every patched address at `@100` (full), the constant `FULL`; no other level is written
- [ ] ⬜ **Patch of parts or groups** — as written — Rodeo: — — the convention's other patch forms (a Patch line for a range, a dimmer group, a DMX address with a level other than full) are not written or read

### Cue list (Looks)

Code: `web/src/features/theatre/looks/cues.ts` (`cueListAsc`, `chanLines`, `cueChannels`, `percentOf`, `seconds`, `nameText`)

- [ ] 🟡 **Clear Cues** — as written — Rodeo: writes — written after Console in every cue list, so a console's cue list is emptied before it imports (as the convention's Clear Cues is meant to do, not checked)
- [ ] 🟡 **Cue** — as written — Rodeo: writes — `Cue n`, numbered 1 upward in the order the Looks palette lists the looks; a look has no cue number of its own
- [ ] 🟡 **Text** — as written — Rodeo: writes — the look's name on one line (line breaks become spaces); `Look n` when the name is blank
- [ ] 🟡 **Up and Down** — as written — Rodeo: writes — both carry the look's fade time in seconds to two places, without trailing zeros; 0 when the fade is 0 or not a number. Rodeo writes the same time both ways
- [ ] 🟡 **Chan** — as written — Rodeo: writes — `Chan ch@pct` pairs, eight to a line, channels in number order, percent 0 to 100 rounded. Only whole-number channels above 0 at a percent above 0 go in (`cueChannels`); a cue with no levels has no Chan line
- [ ] ⬜ **Part** — as written — Rodeo: — — a cue's parts (each part with its own level and fade). Looks have one level per channel, so no Part is written
- [ ] ⬜ **Group, Sub** — as written — Rodeo: — — the group and sub definitions that a console keeps for channels; not written or read

### Manufacturer extensions and reading

Code: none for reading

- [ ] ⬜ **$-prefixed manufacturer keywords** — as written — Rodeo: — — keywords a console maker adds with a `$` prefix; none written, none read
- [ ] ⬜ **Reading a `.asc` file** — all — Rodeo: — — no import. Patch and cue files from a console or another visualiser are never opened by Rodeo

## Open questions

- The convention's text is not in the repo or the survey, so the meaning of each keyword comes from the author's knowledge and from the code's comments. The number after `Patch` is written as the literal `1` in `patchText` with no comment saying what it is.
- `usittPatch` (Stage > Export to Console) writes absolute DMX addresses in the position after the channel, while `asciiPatch` (File > Export > Export ASCII Patch) writes the Dimmer number in that same position when the Dimmer is a whole number. Which of these a console reads as a dimmer, and which as an address, is not checked.
- The `Ident 3:0` header is the only version the code writes; no version row exists in docs/VERSIONS.md, and no earlier version was seen.
- The survey mentions a Lightwright data exchange in `.txt` and `.asc` (Vectorworks Spotlight entry). Whether that text is the same as the USITT patch Rodeo writes is not checked.
- The cue list takes its fade time from each look and writes it as both Up and Down. Whether a console expects a separate down time is not checked.
- A Chan line of eight pairs with five-digit channels would pass 80 columns; no such cue list was tested.

## Next

1. Find the convention's text (a copy of the USITT ASCII 3.0 document, or a public console or visualiser export file) and check the Ident, Patch, Chan and Cue lines against it; moves Ident, Patch line, Chan and Cue from 🟡 to ✅ once checked.
2. Settle the Patch line meaning (the literal 1, and dimmer or address in the number's place) with a console or visualiser import; moves Patch line and Patch from a dimmer.
3. Read `.asc` cue lists into the Looks palette (Clear Cues, Cue, Text, Up, Down, Chan); moves Reading a `.asc` file from ⬜ and gives the Cue lines a reader to check against.
4. Add a USITT row to docs/VERSIONS.md for the header Rodeo writes (Ident 3:0) and tick it when a console has imported a Rodeo file.
5. Write Chan lines by the 80-column rule as Patch lines are; moves Line length to ✅.
6. Check the Lightwright `.asc` and `.txt` exchange (survey: Vectorworks Spotlight, Lightwright) for the same keywords, and note any difference in Open questions.
