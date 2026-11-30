// Counting numbers and letters on: Space numbers, and the copies of Spaces.

/** A number or run of letters moved on by `by`: 9 to 10, Z to AA, z to aa. */
export function nextNumber(value: string, by: number): string {
  if (/^\d+$/.test(value)) return String(Math.max(0, Number(value) + by)).padStart(value.length, "0");
  if (!/^[A-Za-z]+$/.test(value)) return value;
  const lower = value === value.toLowerCase();
  let n = 0;
  for (const c of value.toUpperCase()) n = n * 26 + c.charCodeAt(0) - 64;
  n = Math.max(1, n + by);
  let out = "";
  while (n > 0) {
    n--;
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26);
  }
  return lower ? out.toLowerCase() : out;
}
