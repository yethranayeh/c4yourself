import { parseArgs } from "node:util";
import { aggregateImportGraph, type AggregatedImportGraph } from "./graph/aggregate.ts";
import { buildImportGraph, GraphInputError, type ImportGraph } from "./graph/build.ts";
import { aggregateFolderGraph, type FolderImportGraph } from "./graph/folders.ts";
import { buildFunctionGraph, type FunctionImportGraph } from "./graph/functions.ts";

export const graphHelpText = `Usage: c4yourself graph [options] <tsconfig>...

Prints the module import graph as JSON for the TypeScript programs defined by
the given tsconfig files without running project code.

Emits one graph per condition set: the first uses each tsconfig's own
options, and each '--conditions' flag adds a graph resolving package.json
imports and exports under those conditions instead.

Options:
  --conditions <names>  A comma-separated condition set, such as bun or
                        browser,worker. Repeat for more sets.
  --level <level>       Aggregate the output. 'packages' groups files by the
                        nearest package.json at or below the working
                        directory. 'folders' builds one folder tree per
                        package. 'functions' lists the named functions and
                        methods in each module and the calls between them.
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

type GraphOutputOptions = {
  tsconfigs: Array<string>;
  conditionSets: Array<Array<string> | null>;
  level: string | undefined;
};

function printGraph(options: GraphOutputOptions, io: CommandIo): number {
  try {
    const graph = buildImportGraph({
      tsconfigs: options.tsconfigs,
      conditionSets: options.conditionSets,
      cwd: process.cwd(),
    });
    let output: ImportGraph | AggregatedImportGraph | FolderImportGraph | FunctionImportGraph =
      graph;
    if (options.level === "folders") {
      output = aggregateFolderGraph(graph, process.cwd());
    } else if (options.level === "packages") {
      output = aggregateImportGraph(graph, process.cwd());
    } else if (options.level === "functions") {
      output = buildFunctionGraph(graph, process.cwd());
    }
    io.stdout(`${JSON.stringify(output, null, 2)}\n`);
    return 0;
  } catch (error) {
    if (error instanceof GraphInputError) {
      return io.usageError(error.message);
    }

    throw error;
  }
}

export function runGraph(args: Array<string>, io: CommandIo): number {
  let parsed;
  try {
    parsed = parseArgs({
      args,
      options: {
        conditions: { type: "string", multiple: true },
        level: { type: "string" },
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

  const level = parsed.values.level;
  if (level !== undefined && level !== "packages" && level !== "folders" && level !== "functions") {
    return io.usageError(`unknown level '${level}'`);
  }

  if (parsed.positionals.length === 0) {
    return io.usageError("graph needs at least one tsconfig file");
  }

  const explicitSets = (parsed.values.conditions ?? []).map(parseConditionSet);
  if (explicitSets.some((set) => set.length === 0)) {
    return io.usageError("--conditions needs at least one condition name");
  }

  return printGraph(
    { tsconfigs: parsed.positionals, conditionSets: [null, ...explicitSets], level },
    io,
  );
}
