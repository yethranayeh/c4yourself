import { afterAll, describe, expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type FunctionConditionGraph, type FunctionImportGraph } from "../src/graph/functions.ts";
import type { FunctionNeighbourGraph, NeighbourQuery } from "../src/index.ts";

const cliPath = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const fixturesPath = fileURLToPath(new URL("./fixtures", import.meta.url));
const temporaryFolders: Array<string> = [];

afterAll(() => {
  for (const folder of temporaryFolders) {
    rmSync(folder, { recursive: true, force: true });
  }
});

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

// A copy in a temporary folder, next to the shared base tsconfig, for tests that add files
function copyFixture(name: string): string {
  const folder = mkdtempSync(join(tmpdir(), "c4yourself-"));
  temporaryFolders.push(folder);
  cpSync(join(fixturesPath, "tsconfig.base.json"), join(folder, "tsconfig.base.json"));
  cpSync(fixture(name), join(folder, name), { recursive: true });
  return join(folder, name);
}

function copyCallsFixture(): string {
  const folder = copyFixture("calls");
  // The fixture asks for node types, which resolve through the repository's node_modules
  symlinkSync(join(fixturesPath, "..", "..", "node_modules"), join(folder, "..", "node_modules"));
  return folder;
}

// Links a workspace package the way a workspace install does
function workspaceCopy(): string {
  const folder = copyFixture("workspace");
  const scope = join(folder, "packages/app/node_modules/@fixture");
  mkdirSync(scope, { recursive: true });
  symlinkSync(join(folder, "packages/lib"), join(scope, "lib"));
  return folder;
}

const fieldsLines = [
  "function seed(): number {",
  "  return 1;",
  "}",
  "",
  "export function withDefault(value = seed()): number {",
  "  return value;",
  "}",
  "",
  "export class Holder {",
  "  field = seed();",
  "}",
];

const queries = ["--level", "functions", "tsconfig.json"];

describe("c4yourself graph --level functions (calls)", () => {
  test("lists one edge per call site", () => {
    const document = functionsOf(fixture("calls"), "tsconfig.json");
    expect(document.graphs).toHaveLength(1);
    const graph = document.graphs[0]!;
    expect(graph.conditions).toBeNull();
    expect(graph.complete).toBe(true);
    expect(graph.edges).toEqual([
      { from: "src/a.ts", to: "src/a.ts#local", line: 97, specifier: "local" },
      { from: "src/a.ts", to: "src/a.ts#local", line: 99, specifier: "local" },
      {
        from: "src/a.ts#Derived/constructor",
        to: "src/a.ts#Base/constructor",
        line: 33,
        specifier: "super",
      },
      {
        from: "src/a.ts#Derived/run",
        to: "src/a.ts#Base/run",
        line: 36,
        specifier: "super.run",
      },
      {
        from: "src/a.ts#Station/open",
        to: "src/a.ts#Station/constructor",
        line: 43,
        specifier: "Station",
      },
      {
        from: "src/a.ts#outer",
        to: "src/a.ts#outer/inner",
        line: 64,
        specifier: "inner",
      },
      { from: "src/a.ts#outer/inner", to: "src/a.ts#local", line: 63, specifier: "local" },
      { from: "src/a.ts#recurse", to: "src/a.ts#local", line: 12, specifier: "local" },
      { from: "src/a.ts#recurse", to: "src/a.ts#recurse", line: 14, specifier: "recurse" },
      {
        from: "src/a.ts#throughCallback",
        to: "src/a.ts#local",
        line: 59,
        specifier: "local",
      },
      { from: "src/a.ts#usesCall", to: "src/a.ts#local", line: 88, specifier: "local.call" },
      { from: "src/a.ts#usesHelper", to: "src/b.ts#helper", line: 19, specifier: "alias" },
      { from: "src/a.ts#usesHelper", to: "src/b.ts#helper", line: 19, specifier: "helper" },
      {
        from: "src/a.ts#usesOverload",
        to: "src/b.ts#overloaded",
        line: 23,
        specifier: "overloaded",
      },
      {
        from: "src/a.ts#usesStation",
        to: "src/a.ts#Station/start",
        line: 52,
        specifier: "station.start",
      },
      {
        from: "src/a.ts#usesStation",
        to: "src/a.ts#Station/open",
        line: 53,
        specifier: "Station.open",
      },
      { from: "src/a.ts#usesTag", to: "src/a.ts#tagged", line: 84, specifier: "tagged" },
      {
        from: "src/chain.ts#chained",
        to: "src/chain.ts#Box/open",
        line: 15,
        specifier: "make(...).open",
      },
      { from: "src/chain.ts#chained", to: "src/chain.ts#make", line: 15, specifier: "make" },
      {
        from: "src/chain.ts#make",
        to: "src/chain.ts#Box/constructor",
        line: 11,
        specifier: "Box",
      },
    ]);
  });

  test("lists external calls beside the gaps", () => {
    const graph = onlyFunctions(fixture("calls"), "tsconfig.json");
    expect(graph.externals).toEqual([
      { from: "src/a.ts#external", line: 72, specifier: "Math.max" },
      { from: "src/a.ts#external", line: 72, specifier: "readFileSync" },
      { from: "src/a.ts#throughCallback", line: 59, specifier: "[...].map" },
      { from: "src/chain.ts#announces", line: 19, specifier: "console.log" },
      { from: "src/chain.ts#joins", line: 31, specifier: "[...].join" },
      { from: "src/chain.ts#owns", line: 35, specifier: "{...}.hasOwnProperty" },
      { from: "src/chain.ts#readTrimmed", line: 23, specifier: "execFileSync" },
      {
        from: "src/chain.ts#readTrimmed",
        line: 23,
        specifier: "execFileSync(...).trim",
      },
    ]);
  });

  test("lists the gaps by reason", () => {
    const graph = onlyFunctions(fixture("calls"), "tsconfig.json");
    expect(graph.gaps).toEqual([
      { from: "src/a.ts", line: 99, specifier: "(() => local())", reason: "anonymous" },
      { from: "src/a.ts#computedCall", line: 76, specifier: "handlers[key]", reason: "unresolved" },
      {
        from: "src/a.ts#external",
        line: 72,
        specifier: "readPort",
        reason: "declaration-without-source",
      },
      { from: "src/a.ts#indirect", line: 68, specifier: "callback", reason: "indirect" },
      {
        from: "src/a.ts#makesEmpty",
        line: 94,
        specifier: "Empty",
        reason: "declaration-without-source",
      },
    ]);
  });

  test("keeps every specifier short and on one line", () => {
    const graph = onlyFunctions(fixture("calls"), "tsconfig.json");
    const specifiers = [
      ...graph.edges.map((edge) => edge.specifier),
      ...graph.externals.map((external) => external.specifier),
      ...graph.gaps.map((gap) => gap.specifier),
    ];
    for (const specifier of specifiers) {
      expect(specifier).not.toContain("\n");
    }
    expect(graph.edges.filter((edge) => edge.from === "src/chain.ts#chained")).toEqual([
      {
        from: "src/chain.ts#chained",
        to: "src/chain.ts#Box/open",
        line: 15,
        specifier: "make(...).open",
      },
      { from: "src/chain.ts#chained", to: "src/chain.ts#make", line: 15, specifier: "make" },
    ]);
    expect(
      graph.externals.filter((external) => external.from === "src/chain.ts#readTrimmed"),
    ).toEqual([
      { from: "src/chain.ts#readTrimmed", line: 23, specifier: "execFileSync" },
      { from: "src/chain.ts#readTrimmed", line: 23, specifier: "execFileSync(...).trim" },
    ]);
    expect(graph.externals.filter((external) => external.from === "src/chain.ts#joins")).toEqual([
      { from: "src/chain.ts#joins", line: 31, specifier: "[...].join" },
    ]);
    expect(graph.externals.filter((external) => external.from === "src/chain.ts#owns")).toEqual([
      { from: "src/chain.ts#owns", line: 35, specifier: "{...}.hasOwnProperty" },
    ]);
  });

  test("keeps every call site on a node in the document", () => {
    const graph = onlyFunctions(fixture("calls"), "tsconfig.json");
    expect(graph.nodes.map((node) => node.id)).toEqual([
      "src/a.ts",
      "src/a.ts#Base/constructor",
      "src/a.ts#Base/run",
      "src/a.ts#Derived/constructor",
      "src/a.ts#Derived/run",
      "src/a.ts#Station/constructor",
      "src/a.ts#Station/get state",
      "src/a.ts#Station/open",
      "src/a.ts#Station/start",
      "src/a.ts#computedCall",
      "src/a.ts#external",
      "src/a.ts#indirect",
      "src/a.ts#local",
      "src/a.ts#makesEmpty",
      "src/a.ts#outer",
      "src/a.ts#outer/inner",
      "src/a.ts#recurse",
      "src/a.ts#tagged",
      "src/a.ts#throughCallback",
      "src/a.ts#usesCall",
      "src/a.ts#usesHelper",
      "src/a.ts#usesOverload",
      "src/a.ts#usesStation",
      "src/a.ts#usesTag",
      "src/b.ts",
      "src/b.ts#helper",
      "src/b.ts#overloaded",
      "src/chain.ts",
      "src/chain.ts#Box/constructor",
      "src/chain.ts#Box/open",
      "src/chain.ts#announces",
      "src/chain.ts#chained",
      "src/chain.ts#joins",
      "src/chain.ts#make",
      "src/chain.ts#owns",
      "src/chain.ts#readTrimmed",
      "src/env.d.ts",
    ]);
    const byId = new Map(graph.nodes.map((node) => [node.id, node]));
    for (const edge of graph.edges) {
      expect(byId.has(edge.from)).toBe(true);
      expect(byId.has(edge.to)).toBe(true);
      expect(byId.get(edge.to)?.kind).not.toBe("module");
    }
    for (const gap of graph.gaps) {
      expect(byId.has(gap.from)).toBe(true);
    }
    for (const external of graph.externals) {
      expect(byId.has(external.from)).toBe(true);
    }
  });

  test("prints byte-identical output for two runs", () => {
    const cwd = fixture("calls");
    const firstGraph = runGraph(cwd, "--level", "functions", "tsconfig.json");
    const secondGraph = runGraph(cwd, "--level", "functions", "tsconfig.json");
    expect(firstGraph.exitCode).toBe(0);
    expect(secondGraph.exitCode).toBe(0);
    expect(secondGraph.stderr).toBe("");
    expect(secondGraph.stdout).toBe(firstGraph.stdout);
  });

  test("attributes a default parameter to its function and a class field to the module", () => {
    const folder = copyCallsFixture();
    writeFileSync(join(folder, "src/fields.ts"), `${fieldsLines.join("\n")}\n`);
    const graph = onlyFunctions(folder, "tsconfig.json");
    const touchesFields = (id: string) => id.startsWith("src/fields.ts");
    expect(
      graph.edges.filter((edge) => touchesFields(edge.from) || touchesFields(edge.to)),
    ).toEqual([
      { from: "src/fields.ts", to: "src/fields.ts#seed", line: 10, specifier: "seed" },
      { from: "src/fields.ts#withDefault", to: "src/fields.ts#seed", line: 5, specifier: "seed" },
    ]);
    expect(graph.gaps.filter((gap) => touchesFields(gap.from))).toEqual([]);
    expect(graph.nodes.some((node) => node.id === "src/fields.ts#Holder")).toBe(false);
  });
});

describe("c4yourself graph --level functions on a workspace", () => {
  const configs = ["packages/app/tsconfig.json", "packages/lib/tsconfig.json"];

  test("maps a call through built declarations back to the source node", () => {
    const graph = onlyFunctions(workspaceCopy(), ...configs);
    expect(graph.edges).toEqual([
      {
        from: "packages/app/src/main.ts",
        to: "packages/lib/src/value.ts#double",
        line: 3,
        specifier: "double",
      },
      {
        from: "packages/app/src/main.ts",
        to: "packages/lib/src/value.ts#double",
        line: 4,
        specifier: "operations.double",
      },
    ]);
    expect(graph.externals).toEqual([]);
    expect(graph.gaps).toEqual([]);
    expect(graph.nodes.filter((node) => node.id.includes("/build/"))).toEqual([]);
  });
});

describe("c4yourself query --level functions (calls)", () => {
  test("answers the calls, callers and gaps of a function", () => {
    const cwd = fixture("calls");
    const recurse = functionGraph(queryOf(cwd, "src/a.ts#recurse", ...queries));
    expect(recurse.calls).toEqual([
      { to: "src/a.ts#local", line: 12, specifier: "local" },
      { to: "src/a.ts#recurse", line: 14, specifier: "recurse" },
    ]);
    expect(recurse.calledBy).toEqual([
      { from: "src/a.ts#recurse", line: 14, specifier: "recurse" },
    ]);
    expect(recurse.gaps).toEqual([]);
    const indirect = functionGraph(queryOf(cwd, "src/a.ts#indirect", ...queries));
    expect(indirect.calls).toEqual([]);
    expect(indirect.calledBy).toEqual([]);
    expect(indirect.gaps).toEqual([{ line: 68, specifier: "callback", reason: "indirect" }]);
  });

  test("answers a module's call sites", () => {
    const graph = functionGraph(queryOf(fixture("calls"), "src/a.ts", ...queries));
    expect(graph.calls).toEqual([
      { to: "src/a.ts#local", line: 97, specifier: "local" },
      { to: "src/a.ts#local", line: 99, specifier: "local" },
    ]);
    expect(graph.calledBy).toEqual([]);
    expect(graph.gaps).toEqual([{ line: 99, specifier: "(() => local())", reason: "anonymous" }]);
    expect(graph.externals).toEqual([]);
  });

  test("separates a function's external calls from its gaps", () => {
    const graph = functionGraph(queryOf(fixture("calls"), "src/a.ts#external", ...queries));
    expect(graph.externals).toEqual([
      { line: 72, specifier: "Math.max" },
      { line: 72, specifier: "readFileSync" },
    ]);
    expect(graph.gaps).toEqual([
      { line: 72, specifier: "readPort", reason: "declaration-without-source" },
    ]);
  });

  test("lists callers in document order", () => {
    const graph = functionGraph(queryOf(fixture("calls"), "src/a.ts#local", ...queries));
    expect(graph.calls).toEqual([]);
    expect(graph.calledBy).toEqual([
      { from: "src/a.ts", line: 97, specifier: "local" },
      { from: "src/a.ts", line: 99, specifier: "local" },
      { from: "src/a.ts#outer/inner", line: 63, specifier: "local" },
      { from: "src/a.ts#recurse", line: 12, specifier: "local" },
      { from: "src/a.ts#throughCallback", line: 59, specifier: "local" },
      { from: "src/a.ts#usesCall", line: 88, specifier: "local.call" },
    ]);
  });
});
