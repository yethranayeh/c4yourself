import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type FunctionConditionGraph, type FunctionImportGraph } from "../src/graph/functions.ts";
import type { FunctionNeighbourGraph, NeighbourQuery } from "../src/index.ts";

const cliPath = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const fixturesPath = fileURLToPath(new URL("./fixtures", import.meta.url));

function runGraph(cwd: string, ...args: Array<string>) {
  const result = Bun.spawnSync(["bun", cliPath, "graph", ...args], { cwd });
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

function runQuery(cwd: string, ...args: Array<string>) {
  const result = Bun.spawnSync(["bun", cliPath, "query", ...args], { cwd });
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

function fixture(name: string): string {
  return join(fixturesPath, name);
}

function functionsOf(cwd: string, ...args: Array<string>): FunctionImportGraph {
  const result = runGraph(cwd, "--level", "functions", ...args);
  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
  return JSON.parse(result.stdout);
}

function onlyFunctions(cwd: string, ...args: Array<string>): FunctionConditionGraph {
  const document = functionsOf(cwd, ...args);
  expect(document.graphs).toHaveLength(1);
  return document.graphs[0]!;
}

function queryOf(cwd: string, ...args: Array<string>): NeighbourQuery {
  const result = runQuery(cwd, ...args);
  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
  return JSON.parse(result.stdout);
}

function functionGraph(result: NeighbourQuery): FunctionNeighbourGraph {
  expect(result.graphs).toHaveLength(1);
  return result.graphs[0] as FunctionNeighbourGraph;
}

const expectedReferences = [
  { from: "src/main.ts", to: "src/main.ts#local", file: "src/main.ts", line: 23 },
  { from: "src/main.ts", to: "src/main.ts#local", file: "src/main.ts", line: 24 },
  { from: "src/main.ts", to: "src/main.ts#local", file: "src/main.ts", line: 26 },
  { from: "src/main.ts", to: "src/main.ts#local", file: "src/main.ts", line: 27 },
  { from: "src/main.ts", to: "src/main.ts#local", file: "src/main.ts", line: 29 },
  { from: "src/main.ts", to: "src/main.ts#local", file: "src/main.ts", line: 35 },
  { from: "src/main.ts", to: "src/main.ts#local", file: "src/main.ts", line: 38 },
  { from: "src/main.ts", to: "src/main.ts#Box/open", file: "src/main.ts", line: 41 },
  { from: "src/main.ts", to: "src/extra.ts#helper", file: "src/main.ts", line: 45 },
  { from: "src/main.ts#returnsLocal", to: "src/main.ts#local", file: "src/main.ts", line: 32 },
];

const excludedLines = [
  1, // import clause
  3, // import clause
  4, // import clause
  6, // function declaration name
  31, // function declaration name
  42, // getter read
  47, // call
  48, // new
  49, // tagged template
  50, // export clause
];

const queries = ["--level", "functions", "tsconfig.json"];

describe("c4yourself graph --level functions (references)", () => {
  test("lists every named function used as a value", () => {
    const graph = onlyFunctions(fixture("references"), "tsconfig.json");
    expect(graph.references).toEqual(expectedReferences);
  });

  test("records nothing for a call, new, tagged template, declaration name, import clause, export clause or getter read", () => {
    const graph = onlyFunctions(fixture("references"), "tsconfig.json");
    for (const line of excludedLines) {
      expect(graph.references.filter((reference) => reference.line === line)).toEqual([]);
    }
    const ids = new Set(graph.nodes.map((node) => node.id));
    expect(ids.has("src/main.ts#Box/constructor")).toBe(true);
    expect(ids.has("src/extra.ts#tag")).toBe(true);
    expect(ids.has("src/env.d.ts#declared")).toBe(false);
    const targets = graph.references.map((reference) => reference.to);
    expect(targets).not.toContain("src/main.ts#Box/constructor");
    expect(targets).not.toContain("src/extra.ts#tag");
    expect(targets.some((target) => target.startsWith("src/env.d.ts#"))).toBe(false);
  });

  test("attributes a top-level use to the module", () => {
    const graph = onlyFunctions(fixture("references"), "tsconfig.json");
    expect(graph.references.filter((reference) => reference.line === 45)).toEqual([
      { from: "src/main.ts", to: "src/extra.ts#helper", file: "src/main.ts", line: 45 },
    ]);
  });

  test("carries the same references in every condition graph", () => {
    const document = functionsOf(fixture("references"), "--conditions", "bun", "tsconfig.json");
    expect(document.graphs).toHaveLength(2);
    expect(document.graphs[1]!.references).toEqual(document.graphs[0]!.references);
  });

  test("prints byte-identical output for two runs", () => {
    const cwd = fixture("references");
    const firstGraph = runGraph(cwd, "--level", "functions", "tsconfig.json");
    const secondGraph = runGraph(cwd, "--level", "functions", "tsconfig.json");
    expect(firstGraph.exitCode).toBe(0);
    expect(secondGraph.exitCode).toBe(0);
    expect(secondGraph.stderr).toBe("");
    expect(secondGraph.stdout).toBe(firstGraph.stdout);
  });
});

describe("c4yourself query --level functions (references)", () => {
  test("answers the references a function makes and receives", () => {
    const cwd = fixture("references");
    const local = functionGraph(queryOf(cwd, "src/main.ts#local", ...queries));
    expect(local.references).toEqual([]);
    expect(local.referencedBy).toEqual([
      { from: "src/main.ts", file: "src/main.ts", line: 23 },
      { from: "src/main.ts", file: "src/main.ts", line: 24 },
      { from: "src/main.ts", file: "src/main.ts", line: 26 },
      { from: "src/main.ts", file: "src/main.ts", line: 27 },
      { from: "src/main.ts", file: "src/main.ts", line: 29 },
      { from: "src/main.ts", file: "src/main.ts", line: 35 },
      { from: "src/main.ts", file: "src/main.ts", line: 38 },
      { from: "src/main.ts#returnsLocal", file: "src/main.ts", line: 32 },
    ]);
    const returnsLocal = functionGraph(queryOf(cwd, "src/main.ts#returnsLocal", ...queries));
    expect(returnsLocal.references).toEqual([
      { to: "src/main.ts#local", file: "src/main.ts", line: 32 },
    ]);
    expect(returnsLocal.referencedBy).toEqual([]);
  });

  test("answers a module's top-level references", () => {
    const graph = functionGraph(queryOf(fixture("references"), "src/main.ts", ...queries));
    expect(graph.references).toEqual([
      { to: "src/main.ts#local", file: "src/main.ts", line: 23 },
      { to: "src/main.ts#local", file: "src/main.ts", line: 24 },
      { to: "src/main.ts#local", file: "src/main.ts", line: 26 },
      { to: "src/main.ts#local", file: "src/main.ts", line: 27 },
      { to: "src/main.ts#local", file: "src/main.ts", line: 29 },
      { to: "src/main.ts#local", file: "src/main.ts", line: 35 },
      { to: "src/main.ts#local", file: "src/main.ts", line: 38 },
      { to: "src/main.ts#Box/open", file: "src/main.ts", line: 41 },
      { to: "src/extra.ts#helper", file: "src/main.ts", line: 45 },
    ]);
    expect(graph.referencedBy).toEqual([]);
  });
});
