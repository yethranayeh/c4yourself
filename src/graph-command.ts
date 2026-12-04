import { parseArgs } from "node:util";
import { buildImportGraph, GraphInputError } from "./graph/build.ts";

export const graphHelpText = `Usage: c4yourself graph [options] <tsconfig>...

Prints the module import graph as JSON for the TypeScript programs defined by
the given tsconfig files without running project code.

Emits one graph per condition set: the first uses each tsconfig's own
options, and each '--conditions' flag adds a graph resolving package.json
imports and exports under those conditions instead.

Options:
  --conditions <names>  A comma-separated condition set, such as bun or
                        browser,worker. Repeat for more sets.
  -h, --help            Show this help.
`;

export type CommandIo = {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  usageError: (message: string) => number;
};

function parseConditionSet(value: string): Array<string> {
  return value
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");
}

export function runGraph(args: Array<string>, io: CommandIo): number {
  let parsed;
  try {
    parsed = parseArgs({
      args,
      options: {
        conditions: { type: "string", multiple: true },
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

  const explicitSets = (parsed.values.conditions ?? []).map(parseConditionSet);
  if (explicitSets.some((set) => set.length === 0)) {
    return io.usageError("--conditions needs at least one condition name");
  }

  try {
    const graph = buildImportGraph({
      tsconfigs: parsed.positionals,
      conditionSets: [null, ...explicitSets],
      cwd: process.cwd(),
    });
    io.stdout(`${JSON.stringify(graph, null, 2)}\n`);
    return 0;
  } catch (error) {
    if (error instanceof GraphInputError) {
      return io.usageError(error.message);
    }

    throw error;
  }
}
