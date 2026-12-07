import { parseArgs } from "node:util";

import { compareFlows } from "./flow-compare.ts";
import { flowFrom, FlowInputError } from "./flow.ts";
import { GraphInputError } from "./graph/build.ts";
import type { CommandIo } from "./graph-command.ts";

export const flowHelpText = `Usage: c4yourself flow [options] <node> <tsconfig>...

Prints the calls one function can make, walked depth first, as JSON,
without running project code. The node is a function id from the functions
level, with one leading './' ignored. Emits one graph per condition set.

At the functions level, the default, steps are calls, external calls and
gaps in walk order, and a function reached twice is marked repeated and not
expanded. At the folders level the walk is folded to the pairs of folders
it crosses, numbered in order of first appearance in the walk, which is not
a runtime sequence. A folder is one directory, not its subtree, and a pair
counts distinct call sites in the code rather than how often they run. A
call with both ends in one folder is left out and counted, gaps stay
attached to their folder, and external calls are counted per folder.

Read one pair's sites with 'c4yourself flow <node> --level functions
--between <fromFolder>:<toFolder> <tsconfig>...'.

Add --compare <node> to hold two entries against each other at the functions
level. Each side reports its entry, functions count, complete and gaps, and
shared counts the functions both sides reach. onlyA and onlyB hold the
functions only that side reaches, each with the call that first reached it,
ordered by first appearance in that side's walk. Only A means only A reaches
it through resolved calls, so a gap reaches nothing.

Options:
  --level <level>        The view: 'functions' (default) or 'folders'.
  --between <from>:<to>  Print only the call sites between two folders, the
                         same sites a pair counted.
  --compare <node>       Compare with a second entry and print the functions
                         only each side reaches.
  --conditions <names>  A comma-separated condition set, such as bun or
                         browser,worker. Repeat for more sets.
  -h, --help             Show this help.
`;

function parseConditionSet(value: string): Array<string> {
  return value
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");
}

function parseBetween(value: string): { from: string; to: string } | undefined {
  const separator = value.indexOf(":");
  if (separator === -1) {
    return undefined;
  }
  const from = value.slice(0, separator);
  const to = value.slice(separator + 1);
  if (from === "" || to === "") {
    return undefined;
  }
  return { from, to };
}

type FlowLevel = "functions" | "folders";

type ParsedFlow = {
  values: {
    conditions?: Array<string>;
    level?: string;
    between?: string;
    compare?: string;
    help?: boolean;
  };
  positionals: Array<string>;
};

type FlowArguments = {
  node: string;
  tsconfigs: Array<string>;
  conditionSets: Array<Array<string> | null>;
  level: FlowLevel;
  between: { from: string; to: string } | null;
  compare: string | null;
};

type Validation = { arguments: FlowArguments } | { error: string };

function parseLevel(value: string | undefined): FlowLevel | undefined {
  if (value === undefined) {
    return "functions";
  }
  if (value === "functions" || value === "folders") {
    return value;
  }
  return undefined;
}

function validateCompare(
  compare: string | null,
  level: FlowLevel,
  between: { from: string; to: string } | null,
): string | undefined {
  if (compare === null) {
    return undefined;
  }
  if (level === "folders") {
    return "--compare needs --level functions";
  }
  if (between !== null) {
    return "--compare cannot be combined with --between";
  }
  return undefined;
}

function conditionSetsFor(
  parsed: ParsedFlow,
): { conditionSets: Array<Array<string> | null> } | { error: string } {
  const explicitSets = (parsed.values.conditions ?? []).map(parseConditionSet);
  if (explicitSets.some((set) => set.length === 0)) {
    return { error: "--conditions needs at least one condition name" };
  }
  return { conditionSets: [null, ...explicitSets] };
}

function validateArguments(parsed: ParsedFlow): Validation {
  const [node, ...tsconfigs] = parsed.positionals;
  if (node === undefined) {
    return { error: "flow needs a node id" };
  }
  if (tsconfigs.length === 0) {
    return { error: "flow needs at least one tsconfig file" };
  }

  const level = parseLevel(parsed.values.level);
  if (level === undefined) {
    return {
      error: `unknown level '${parsed.values.level}': flow supports 'functions' and 'folders'`,
    };
  }

  let between: { from: string; to: string } | null = null;
  if (parsed.values.between !== undefined) {
    const parsedBetween = parseBetween(parsed.values.between);
    if (parsedBetween === undefined) {
      return { error: "--between needs a from folder and a to folder, as <fromFolder>:<toFolder>" };
    }
    if (level === "folders") {
      return { error: "--between needs --level functions" };
    }
    between = parsedBetween;
  }

  const compare = parsed.values.compare ?? null;
  const compareError = validateCompare(compare, level, between);
  if (compareError !== undefined) {
    return { error: compareError };
  }

  const conditions = conditionSetsFor(parsed);
  if ("error" in conditions) {
    return { error: conditions.error };
  }

  return {
    arguments: {
      node,
      tsconfigs,
      conditionSets: conditions.conditionSets,
      level,
      between,
      compare,
    },
  };
}

export function runFlow(args: Array<string>, io: CommandIo): number {
  let parsed: ParsedFlow;
  try {
    parsed = parseArgs({
      args,
      options: {
        conditions: { type: "string", multiple: true },
        level: { type: "string" },
        between: { type: "string" },
        compare: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
      allowPositionals: true,
    });
  } catch (error) {
    return io.usageError((error as Error).message);
  }

  if (parsed.values.help) {
    io.stdout(flowHelpText);
    return 0;
  }

  const validation = validateArguments(parsed);
  if ("error" in validation) {
    return io.usageError(validation.error);
  }

  try {
    const { compare, ...flowArguments } = validation.arguments;
    const result =
      compare === null
        ? flowFrom({ ...flowArguments, cwd: process.cwd() })
        : compareFlows({
            a: flowArguments.node,
            b: compare,
            tsconfigs: flowArguments.tsconfigs,
            conditionSets: flowArguments.conditionSets,
            cwd: process.cwd(),
          });
    io.stdout(`${JSON.stringify(result, null, 2)}\n`);
    return 0;
  } catch (error) {
    if (error instanceof FlowInputError || error instanceof GraphInputError) {
      return io.usageError(error.message);
    }

    throw error;
  }
}
