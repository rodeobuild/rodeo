// The steps of an agent's edit batch, run in order (tools.ts). A refused step doesn't stop the others: every refusal is
// collected, so the message names each one (ten at most, then "and N more"), and the throw rolls the whole batch back.
// A batch with one refusal keeps that refusal's own message.

export function runEdits(steps: readonly unknown[][], run: (step: unknown[]) => unknown): unknown[] {
  const out: unknown[] = [];
  const refused: { step: number; method: string; why: string }[] = [];
  steps.forEach((step, i) => {
    try {
      out.push(run(step));
    } catch (err) {
      refused.push({ step: i + 1, method: String(step[0]), why: err instanceof Error ? err.message : String(err) });
    }
  });
  if (refused.length === 1) throw new Error(refused[0]!.why);
  if (refused.length) {
    const shown = refused.slice(0, 10).map((r) => `step ${r.step} (${r.method}): ${r.why}`);
    const more = refused.length - shown.length;
    throw new Error(`${refused.length} of ${steps.length} edits refused, none applied:\n${shown.join("\n")}${more > 0 ? `\nand ${more} more` : ""}`);
  }
  return out;
}
