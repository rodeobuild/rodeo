// Vite's import.meta.glob, as the hosts use it to bundle their Ruby and Python sources as text
// (the project's TypeScript has no Vite types). The call must stay a literal import.meta.glob("…", {…}).
// With `eager: true` the files' texts are in the module that asks (one chunk for them all, loaded when
// that module is); without it each file is a chunk of its own, loaded by calling its function.

interface ImportMeta {
  glob<T = unknown>(pattern: string, options: { query?: string; import?: string; eager: true }): Record<string, T>;
  glob<T = unknown>(pattern: string, options?: { query?: string; import?: string; eager?: false }): Record<string, () => Promise<T>>;
}
