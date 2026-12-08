import { parseArgs } from "node:util";

import { callersFrom, CallersInputError } from "./callers.ts";
import { formatCallersText } from "./callers-text.ts";
import { FlowInputError } from "./flow.ts";
import { GraphInputError } from "./graph/build.ts";
import type { CommandIo } from "./graph-command.ts";

export const callersHelpText = `Usage: c4yourself callers [options] <node> <tsconfig>...

Prints the entries that reach one function as text, without running project
code. The node is a function id from the functions level, with one leading
'./' ignored. Emits one graph per condition set.

An entry is a node with no incoming call and no incoming reference, so it is
where the flow starts. A node's call or reference to itself is ignored, so a
recursive function is still an entry. Every module is an entry.

A function held in an object that other code uses later, such as a validator
in a schema, is listed only under the module that builds the object. The code
that uses the object through a library never appears, so an empty or short
list does not prove that nothing is affected. This is separate from gaps, so
it holds even when complete is true.

An entry's distance is the number of steps on a shortest path to the target.
The target itself, when it is an entry, has distance 0 and an empty path. An
entry that cannot reach the target is left out, and entries are ordered by
distance, then by id.

An entry prints as 'd<distance>', then its shortest path, where '->' is a
call and '=>' is a reference. The gap counts follow the entries, and an
incomplete graph ends with a line saying so.

--entries <glob> replaces the entry rule with the node ids matching the glob,
modules included. The syntax is the check rules' glob syntax, where '*' stays
within a segment and '**' crosses segments. Repeat it to add more patterns,
and each pattern must match at least one node id.

complete covers the whole graph here. It is false when the graph holds any
gap, a call it cannot name, because that call could be the one that reaches
the target. In flow, complete has the narrower meaning of covering only the
walk.

Options:
  --entries <glob>      The entry node patterns. Repeat for more patterns.
  --conditions <names>  A comma-separated condition set, such as bun or
                        browser,worker. Repeat for more sets.
  --json                Print the JSON document instead of text.
  -h, --help            Show this help.
`;

function parseConditionSet(value: string): Array<string> {
  return value
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");
}

type ParsedCallers = {
  values: {
    entries?: Array<string>;
    conditions?: Array<string>;
    json?: boolean;
    help?: boolean;
  };
  positionals: Array<string>;
};

type CallersArguments = {
  node: string;
  entries: Array<string>;
  tsconfigs: Array<string>;
  conditionSets: Array<Array<string> | null>;
};

type Validation = { arguments: CallersArguments } | { error: string };

function validateArguments(parsed: ParsedCallers): Validation {
  const [node, ...tsconfigs] = parsed.positionals;
  if (node === undefined) {
    return { error: "callers needs a node id" };
  }
  if (tsconfigs.length === 0) {
    return { error: "callers needs at least one tsconfig file" };
  }

  const explicitSets = (parsed.values.conditions ?? []).map(parseConditionSet);
  if (explicitSets.some((set) => set.length === 0)) {
    return { error: "--conditions needs at least one condition name" };
  }

  return {
    arguments: {
      node,
      entries: parsed.values.entries ?? [],
      tsconfigs,
      conditionSets: [null, ...explicitSets],
    },
  };
}

export function runCallers(args: Array<string>, io: CommandIo): number {
  let parsed: ParsedCallers;
  try {
    parsed = parseArgs({
      args,
      options: {
        entries: { type: "string", multiple: true },
        conditions: { type: "string", multiple: true },
        json: { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
      allowPositionals: true,
    });
  } catch (error) {
    return io.usageError((error as Error).message);
  }

  if (parsed.values.help) {
    io.stdout(callersHelpText);
    return 0;
  }

  const validation = validateArguments(parsed);
  if ("error" in validation) {
    return io.usageError(validation.error);
  }

  try {
    const document = callersFrom({ ...validation.arguments, cwd: process.cwd() });
    if (parsed.values.json) {
      io.stdout(`${JSON.stringify(document, null, 2)}\n`);
      return 0;
    }
    const matchedEntries = validation.arguments.entries.length > 0;
    io.stdout(formatCallersText(document, { matchedEntries }));
    return 0;
  } catch (error) {
    if (
      error instanceof CallersInputError ||
      error instanceof FlowInputError ||
      error instanceof GraphInputError
    ) {
      return io.usageError(error.message);
    }

    throw error;
  }
}
