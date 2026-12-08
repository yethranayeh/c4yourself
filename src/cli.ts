#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { runCallers } from "./callers-command.ts";
import { runCheck } from "./check-command.ts";
import { runFlow } from "./flow-command.ts";
import { runGraph } from "./graph-command.ts";
import { runQuery } from "./query-command.ts";

const helpText = `c4yourself: a map of a TypeScript codebase generated from its code

Usage: c4yourself [options]
       c4yourself graph [options] <tsconfig>...
       c4yourself check [options]
       c4yourself query [options] <node> <tsconfig>...
       c4yourself flow [options] <node> <tsconfig>...
       c4yourself callers [options] <node> <tsconfig>...

Commands:
  graph       Print a TypeScript project's import graph as JSON.
  check       Check a project's import graph for cycles and gaps.
  query       Print one node's neighbours from the import graph as JSON.
  flow        Print the calls one function can make as JSON.
  callers     Print the entries that reach a function as text.

Options:
  -h, --help  Show this help.
  --version   Show the version.
`;

// src/cli.ts and dist/cli.js both sit one folder below package.json
function readVersion(): string {
  const packageJson = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  return packageJson.version;
}

function usageError(message: string): number {
  process.stderr.write(`c4yourself: ${message}\nRun 'c4yourself --help' for usage.\n`);
  return 1;
}

function run(args: Array<string>): number {
  const io = {
    stdout: (text: string) => process.stdout.write(text),
    stderr: (text: string) => process.stderr.write(text),
    usageError,
  };
  if (args[0] === "graph") {
    return runGraph(args.slice(1), io);
  }

  if (args[0] === "check") {
    return runCheck(args.slice(1), io);
  }

  if (args[0] === "query") {
    return runQuery(args.slice(1), io);
  }

  if (args[0] === "flow") {
    return runFlow(args.slice(1), io);
  }

  if (args[0] === "callers") {
    return runCallers(args.slice(1), io);
  }
  let parsed;
  try {
    parsed = parseArgs({
      args,
      options: { help: { type: "boolean", short: "h" }, version: { type: "boolean" } },
      allowPositionals: true,
    });
  } catch (error) {
    return usageError((error as Error).message);
  }

  const [command] = parsed.positionals;
  if (command !== undefined) {
    return usageError(`unknown command '${command}'`);
  }

  if (parsed.values.version && !parsed.values.help) {
    process.stdout.write(`${readVersion()}\n`);
    return 0;
  }

  process.stdout.write(helpText);
  return 0;
}

process.exitCode = run(process.argv.slice(2));
