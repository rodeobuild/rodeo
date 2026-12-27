// The error a run_script call returns when its script throws part way. Each edit the script made before the error is applied
// at once as an undo step of its own and is not rolled back, so the error says they stayed. Free of the page.

/** The script's error, with the number of edits it made before it (each one an undo step) said to have stayed. */
export function scriptFailure(error: string, edits: number): string {
  if (edits <= 0) return error;
  return `${error}\n${edits} ${edits === 1 ? "change" : "changes"} before it stayed: each is an undo step, so Undo takes them back one at a time.`;
}
