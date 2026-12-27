// Loads one part of the agent tools. A failure says which part it was: the bridge reports it once and does not try
// that import again on this page (a browser keeps a module whose fetch failed for the life of the page).

/** A part of the tools that would not load, with the part's name and the browser's reason. */
export class ToolsLoadError extends Error {
  constructor(
    readonly module: string,
    readonly cause: unknown,
  ) {
    super(cause instanceof Error ? cause.message : String(cause));
  }
}

/** Loads one part of the tools; a failure says which part it was. */
export function loadPart<M>(name: string, load: () => Promise<M>): Promise<M> {
  return load().catch((err: unknown) => {
    throw new ToolsLoadError(name, err);
  });
}
