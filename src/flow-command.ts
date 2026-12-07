import { parseArgs } from "node:util";

import { flowFrom, FlowInputError } from "./flow.ts";
import { GraphInputError } from "./graph/build.ts";
import type { CommandIo } from "./graph-command.ts";

export const flowHelpText = `Usage: c4yourself flow [options] <node> <tsconfig>...

Prints the calls one function can make, walked depth first, as JSON,
without running project code. The node is a function id from the functions
level, with one leading './' ignored. Emits one graph per condition set.
Steps are calls, external calls and gaps in walk order. A function reached
twice is marked repeated and not expanded.

Options:
  --conditions <names>  A comma-separated condition set, such as bun or
                        browser,worker. Repeat for more sets.
  -h, --help            Show this help.
`;

function parseConditionSet(value: string): Array<string> {
  return value
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");
}

type ParsedFlow = {
  values: { conditions?: Array<string>; help?: boolean };
  positionals: Array<string>;
};

type FlowArguments = {
  node: string;
  tsconfigs: Array<string>;
  conditionSets: Array<Array<string> | null>;
};

type Validation = { arguments: FlowArguments } | { error: string };

function validateArguments(parsed: ParsedFlow): Validation {
  const [node, ...tsconfigs] = parsed.positionals;
  if (node === undefined) {
    return { error: "flow needs a node id" };
  }
  if (tsconfigs.length === 0) {
    return { error: "flow needs at least one tsconfig file" };
  }

  const explicitSets = (parsed.values.conditions ?? []).map(parseConditionSet);
  if (explicitSets.some((set) => set.length === 0)) {
    return { error: "--conditions needs at least one condition name" };
  }

  return {
    arguments: { node, tsconfigs, conditionSets: [null, ...explicitSets] },
  };
}

export function runFlow(args: Array<string>, io: CommandIo): number {
  let parsed: ParsedFlow;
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
    io.stdout(flowHelpText);
    return 0;
  }

  const validation = validateArguments(parsed);
  if ("error" in validation) {
    return io.usageError(validation.error);
  }

  try {
    const result = flowFrom({
      ...validation.arguments,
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
