/** What stops a script: a plain sentence with the line it happened on. */
export class ScadError extends Error {
  readonly line: number | undefined;
  constructor(message: string, line?: number) {
    super(line === undefined ? message : `line ${line}: ${message}`);
    this.name = "ScadError";
    this.line = line;
  }
}
