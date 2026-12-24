// Line icons for the kinds of work (disciplines.ts), the tool column's commands and what Object Info
// suggests for a selection (suggest.ts), drawn as icons.ts's are: a 24 grid, 1.6 strokes, round ends.

import { UI_ICON } from "./icons.ts";

const svg = (body: string): string =>
  `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;

/** The kinds of work's icons, by Discipline.icon. */
export const WORK_ICON: Record<string, string> = {
  house: svg('<path d="M3.5 11.5L12 4.5l8.5 7"/><path d="M5.5 10v9.5h13V10"/><path d="M10 19.5v-5.5h4v5.5"/>'),
  spotlight: svg('<path d="M8.5 3.5l6.5 3-2.8 6-6.5-3z"/><path d="M10 6.5L12 3"/><path d="M6.5 11L4 20.5M12 13l4.5 7.5"/>'),
  bolt: svg('<path d="M13 3L5.5 13.5H11L10 21l8-11h-5.8z"/>'),
  cube: UI_ICON.cube,
  tree: svg('<path d="M12 21v-8M12 16.5l3-2.5"/><path d="M12 3a5 5 0 014.7 6.7A4 4 0 0115.5 15h-7a4 4 0 01-1.2-5.3A5 5 0 0112 3z"/>'),
  render: UI_ICON.render,
  pencil: svg('<path d="M4 20l1-4.5L16.5 4l3.5 3.5L8.5 19z"/><path d="M14 6.5l3.5 3.5"/>'),
};

/** The commands' icons, by ColumnCommand.icon and Suggestion.icon. */
export const COMMAND_ICON: Record<string, string> = {
  sheet: svg('<rect x="4" y="4" width="16" height="16" rx="1.5"/><path d="M4 9h16M4 14.5h16M10 9v11"/>'),
  weight: svg('<path d="M7 9h10l2.5 11h-15z"/><circle cx="12" cy="6" r="2.7"/>'),
  number: svg('<path d="M9.5 4l-2 16M16.5 4l-2 16M4.5 9h16M3.5 15h16"/>'),
  check: svg('<rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 12.3l2.8 2.8L16 9.5"/>'),
  extrude: svg('<path d="M5 20.5h9l5-3.5H10z"/><path d="M12 13V4M8.5 7.5L12 4l3.5 3.5"/>'),
  add: svg('<path d="M9.5 4a5.5 5.5 0 014.9 8 5.5 5.5 0 11-4.8 8 5.5 5.5 0 01.1-6A5.5 5.5 0 119.5 4z" fill="currentColor" fill-opacity="0.25"/>'),
  subtract: svg('<path d="M14.5 9.5a5.5 5.5 0 10-5 5A5.5 5.5 0 0114.5 9.5z" fill="currentColor" fill-opacity="0.25"/><circle cx="15" cy="15" r="5.5" stroke-dasharray="2 2"/>'),
  intersect: svg('<circle cx="9.5" cy="9.5" r="5.5" stroke-dasharray="2 2"/><circle cx="14.5" cy="14.5" r="5.5" stroke-dasharray="2 2"/><path d="M14.8 9a5.5 5.5 0 01-5.6 6A5.5 5.5 0 0114.8 9z" fill="currentColor"/>'),
  sun: svg('<path d="M3 18h18"/><path d="M5 18a7 7 0 0114 0" stroke-dasharray="2 2"/><circle cx="12" cy="8" r="2.6"/><path d="M12 2.5v1.2M6.8 4.3l.9.9M17.2 4.3l-.9.9"/>'),
  shadow: svg('<path d="M5 14V6l4-2.5L13 6v8z"/><path d="M5 14h8l7 5.5H12z" fill="currentColor" fill-opacity="0.3"/>'),
  render: UI_ICON.render,
  traced: svg('<circle cx="14.5" cy="14.5" r="5.5"/><path d="M3 5l7 5.5M3 5h4M3 5v4"/><path d="M16.5 11.5a3.5 3.5 0 011 1.5"/>'),
  studio: svg('<path d="M4 8.5h3L8.5 6h7L17 8.5h3v10H4z"/><circle cx="12" cy="13" r="3.2"/>'),
  group: svg('<rect x="4" y="4" width="16" height="16" rx="1.5" stroke-dasharray="3 2.4"/><rect x="7.5" y="7.5" width="5" height="5"/><circle cx="14.5" cy="14.5" r="2.5"/>'),
  ungroup: svg('<rect x="3.5" y="3.5" width="7.5" height="7.5"/><circle cx="16.5" cy="16.5" r="4"/><path d="M14 5h5v5M10 19H5v-5"/>'),
  similar: svg('<rect x="4" y="4" width="11" height="11" rx="1.5"/><path d="M18.5 9.5V18a1.5 1.5 0 01-1.5 1.5H9.5M9.5 7v5M7 9.5h5"/>'),
  duplicate: svg('<rect x="4" y="4" width="11.5" height="11.5" rx="1.5"/><path d="M19.5 9v9a1.5 1.5 0 01-1.5 1.5H9"/>'),
  align: svg('<path d="M4 3.5v17"/><rect x="7" y="6" width="12" height="4.5" rx="1"/><rect x="7" y="13.5" width="7.5" height="4.5" rx="1"/>'),
  build: svg('<path d="M4 20V9l8-5 8 5v11z"/><path d="M4 13.5h16M9 20v-3.5h6V20"/>'),
  edit: svg('<path d="M12 5H6a1.5 1.5 0 00-1.5 1.5V18A1.5 1.5 0 006 19.5h11.5A1.5 1.5 0 0019 18v-6"/><path d="M10 14l.7-3L18 3.7l2.3 2.3-7.3 7.3z"/>'),
  symbol: svg('<circle cx="12" cy="12" r="8"/><path d="M12 7.5v9M7.5 12h9"/>'),
  crop: svg('<path d="M7.5 3v13.5H21M3 7.5h13.5V21"/>'),
};
