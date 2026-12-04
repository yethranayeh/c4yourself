import { parseArgs } from "node:util";
import { buildImportGraph, GraphInputError } from "./graph/build.ts";

export const graphHelpText = `Usage: c4yourself graph [options] <tsconfig>...

Prints the module-level import graph of the TypeScript programs that the given
tsconfig files describe, as JSON. No code of the project is run.

Options:
  -h, --help  Show this help.
`;

export type CommandIo = { stdout: (text: string) => void; usageError: (message: string) => number };

export function runGraph(args: Array<string>, io: CommandIo): number {
  let parsed;
  try {
    parsed = parseArgs({
      args,
      options: {
        help: { type: "boolean", short: "h" },
      },
      allowPositionals: true,
    });
  } catch (error) {
    return io.usageError((error as Error).message);
  }

  if (parsed.values.help) {
    io.stdout(graphHelpText);
    return 0;
  }

  if (parsed.positionals.length === 0) {
    return io.usageError("graph needs at least one tsconfig file");
  }

  try {
    const graph = buildImportGraph({ tsconfigs: parsed.positionals, cwd: process.cwd() });
    io.stdout(`${JSON.stringify(graph, null, 2)}\n`);
    return 0;
  } catch (error) {
    if (error instanceof GraphInputError) {
      return io.usageError(error.message);
    }

    throw error;
  }
}
