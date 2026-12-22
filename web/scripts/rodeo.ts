// The rodeo command (cli/ packages it as @rodeo.build/cli). In the repository: cd web && npx tsx scripts/rodeo.ts <command> …

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// The converter is loaded only once the version is known to do: its modules use fs.glob, which an
// older Node refuses at load time, before it could say why.
const major = Number(process.versions.node.split(".")[0]);
if (major < 22) {
  process.stderr.write(`Rodeo needs Node 22 or later; this is ${process.versions.node}.\n`);
  process.exitCode = 2;
} else {
  // Awaiting a WebAssembly module is nothing Node counts as pending work, and with none it blocks until the engine has
  // finished compiling everything in the background, a second or two at a time: a timer keeps it running meanwhile
  const busy = setInterval(() => {}, 1_000_000);
  const code = await main();
  // and it waits for the same at the end: what was written is let out, then the command is done
  await Promise.all([process.stdout, process.stderr].map((out) => new Promise<void>((done) => out.write("", () => done()))));
  clearInterval(busy);
  process.exit(code);
}

/** Runs the command with the process's arguments and streams; resolves to the exit code. */
async function main(): Promise<number> {
  // node.ts first: the Node loaders for web-ifc, rhino3dm and rvt-rs.
  const { setWasmDir } = await import("../src/convert/node.ts");
  const { addCommand, runCli } = await import("../src/convert/cli.ts");
  const core = await import("../src/convert/index.ts");
  const { runMcpCli } = await import("../src/features/mcp/cli.ts");
  const version = process.env.RODEO_VERSION ?? "dev";
  // rodeo mcp: the MCP server for agents over files on this computer; it writes nothing but protocol to stdout
  addCommand("mcp", "an MCP server for Claude, Cursor and other agents (--cwd <folder>)", async (args) => {
    await runMcpCli(args, core, version);
    return Number(process.exitCode ?? 0);
  });

  // The bundle (cli/build.mjs) carries rvt_bg.wasm in the folder it writes, beside this file.
  const here = dirname(fileURLToPath(import.meta.url));
  if (existsSync(join(here, "rvt_bg.wasm"))) setWasmDir(here);

  return runCli(process.argv.slice(2), {
    out: (text) => {
      process.stdout.write(text);
    },
    err: (text) => {
      process.stderr.write(text);
    },
    tty: process.stderr.isTTY === true,
    version,
    cwd: process.cwd(),
  });
}
