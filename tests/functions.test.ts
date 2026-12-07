import { afterAll, describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type FunctionConditionGraph,
  type FunctionImportGraph,
  type FunctionNode,
  type FunctionTreeNode,
} from "../src/graph/functions.ts";
import { type FunctionNeighbourGraph, type NeighbourQuery } from "../src/index.ts";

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

// A copy in a temporary folder, next to the shared base tsconfig, for tests that add files
function copyFixture(name: string): string {
  const folder = mkdtempSync(join(tmpdir(), "c4yourself-"));
  temporaryFolders.push(folder);
  cpSync(join(fixturesPath, "tsconfig.base.json"), join(folder, "tsconfig.base.json"));
  cpSync(fixture(name), join(folder, name), { recursive: true });
  return join(folder, name);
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

const collideLines = [
  "export function run(flag: boolean) {",
  "  if (flag) {",
  "    const later = () => 1;",
  "    return later();",
  "  }",
  "  {",
  "    const later = () => 2;",
  "    return later();",
  "  }",
  "}",
];

describe("c4yourself graph --level functions", () => {
  test("lists the named functions and methods of each module", () => {
    const document = functionsOf(fixture("functions"), "tsconfig.json");
    expect(document.formatVersion).toBe(2);
    expect(document.level).toBe("functions");
    expect(document.tsconfigs).toEqual(["tsconfig.json"]);
    expect(document.graphs).toHaveLength(1);
    const graph = document.graphs[0]!;
    expect(graph.conditions).toBeNull();
    expect(graph.complete).toBe(true);
    expect(graph.nodes.map((node) => node.id)).toEqual([
      "src/empty.ts",
      "src/env.d.ts",
      "src/main.ts",
      "src/main.ts#Config/constructor",
      "src/main.ts#Config/get value",
      "src/main.ts#Config/run",
      "src/main.ts#Config/set value",
      "src/main.ts#Holder/handlers/start",
      "src/main.ts#Widget/draw",
      "src/main.ts#handler",
      "src/main.ts#handler/inner",
      "src/main.ts#lazy",
      "src/main.ts#load",
      "src/main.ts#load/later",
      "src/main.ts#load/parse",
      "src/main.ts#pick",
      "src/main.ts#registry/start",
      "src/main.ts#registry/stop",
      "src/main.ts#routes/task/run",
    ]);
    const mainNodes = graph.nodes.filter((node): node is FunctionNode =>
      node.id.startsWith("src/main.ts#"),
    );
    expect(
      mainNodes.map((node) => ({
        id: node.id,
        name: node.name,
        kind: node.kind,
        parent: node.parent,
      })),
    ).toEqual([
      {
        id: "src/main.ts#Config/constructor",
        name: "constructor",
        kind: "constructor",
        parent: "src/main.ts",
      },
      {
        id: "src/main.ts#Config/get value",
        name: "value",
        kind: "getter",
        parent: "src/main.ts",
      },
      { id: "src/main.ts#Config/run", name: "run", kind: "method", parent: "src/main.ts" },
      {
        id: "src/main.ts#Config/set value",
        name: "value",
        kind: "setter",
        parent: "src/main.ts",
      },
      {
        id: "src/main.ts#Holder/handlers/start",
        name: "start",
        kind: "function",
        parent: "src/main.ts",
      },
      { id: "src/main.ts#Widget/draw", name: "draw", kind: "method", parent: "src/main.ts" },
      { id: "src/main.ts#handler", name: "handler", kind: "function", parent: "src/main.ts" },
      {
        id: "src/main.ts#handler/inner",
        name: "inner",
        kind: "function",
        parent: "src/main.ts#handler",
      },
      { id: "src/main.ts#lazy", name: "lazy", kind: "function", parent: "src/main.ts" },
      { id: "src/main.ts#load", name: "load", kind: "function", parent: "src/main.ts" },
      {
        id: "src/main.ts#load/later",
        name: "later",
        kind: "function",
        parent: "src/main.ts#load",
      },
      {
        id: "src/main.ts#load/parse",
        name: "parse",
        kind: "function",
        parent: "src/main.ts#load",
      },
      { id: "src/main.ts#pick", name: "pick", kind: "function", parent: "src/main.ts" },
      {
        id: "src/main.ts#registry/start",
        name: "start",
        kind: "method",
        parent: "src/main.ts",
      },
      { id: "src/main.ts#registry/stop", name: "stop", kind: "function", parent: "src/main.ts" },
      { id: "src/main.ts#routes/task/run", name: "run", kind: "method", parent: "src/main.ts" },
    ]);
    for (const node of mainNodes) {
      expect(node.id).not.toContain("@");
    }
  });

  test("uses each declaration's own line range", () => {
    const graph = onlyFunctions(fixture("functions"), "tsconfig.json");
    const nodes = new Map(graph.nodes.map((node) => [node.id, node]));
    expect(nodes.get("src/main.ts#load")).toMatchObject({ line: 5, endLine: 14 });
    expect(nodes.get("src/main.ts#Config/run")).toMatchObject({ line: 24, endLine: 24 });
    expect(nodes.get("src/main.ts#pick")).toMatchObject({ line: 37, endLine: 39 });
    expect(nodes.get("src/main.ts#handler")).toMatchObject({ line: 16, endLine: 19 });
    expect(nodes.get("src/main.ts#handler/inner")).toMatchObject({ line: 17, endLine: 17 });
    expect(nodes.get("src/main.ts#lazy")).toMatchObject({ line: 49, endLine: 49 });
    expect(nodes.get("src/main.ts#routes/task/run")).toMatchObject({ line: 46, endLine: 46 });
    expect(nodes.get("src/main.ts#Widget/draw")).toMatchObject({ line: 52, endLine: 52 });
    expect(nodes.get("src/main.ts#Holder/handlers/start")).toMatchObject({
      line: 56,
      endLine: 56,
    });
  });

  test("keeps ids unique with every parent in the document", () => {
    const graph = onlyFunctions(fixture("functions"), "tsconfig.json");
    const ids = graph.nodes.map((node) => node.id);
    expect(new Set(ids).size).toBe(ids.length);
    const byId = new Map<string, FunctionTreeNode>(graph.nodes.map((node) => [node.id, node]));
    for (const node of graph.nodes) {
      if (node.parent === null) {
        continue;
      }
      expect(byId.has(node.parent)).toBe(true);
    }
    for (const node of graph.nodes) {
      if (node.kind === "module") {
        continue;
      }
      const parent = byId.get(node.parent);
      if (parent !== undefined && parent.kind !== "module") {
        expect(node.line).toBeGreaterThanOrEqual(parent.line);
        expect(node.endLine).toBeLessThanOrEqual(parent.endLine);
      }
    }
  });

  test("makes a module with no functions a root with no children", () => {
    const graph = onlyFunctions(fixture("functions"), "tsconfig.json");
    const empty = graph.nodes.find((node) => node.id === "src/empty.ts");
    expect(empty).toEqual({ id: "src/empty.ts", name: "empty.ts", parent: null, kind: "module" });
    expect(graph.nodes.some((node) => node.parent === "src/empty.ts")).toBe(false);
    const env = graph.nodes.find((node) => node.id === "src/env.d.ts");
    expect(env).toEqual({ id: "src/env.d.ts", name: "env.d.ts", parent: null, kind: "module" });
  });

  test("prints byte-identical output for two runs", () => {
    const cwd = fixture("functions");
    const firstGraph = runGraph(cwd, "--level", "functions", "tsconfig.json");
    const secondGraph = runGraph(cwd, "--level", "functions", "tsconfig.json");
    expect(firstGraph.exitCode).toBe(0);
    expect(secondGraph.exitCode).toBe(0);
    expect(firstGraph.stderr).toBe("");
    expect(secondGraph.stderr).toBe("");
    expect(secondGraph.stdout).toBe(firstGraph.stdout);
    const firstQuery = runQuery(cwd, "src/main.ts#load", "--level", "functions", "tsconfig.json");
    const secondQuery = runQuery(cwd, "src/main.ts#load", "--level", "functions", "tsconfig.json");
    expect(firstQuery.exitCode).toBe(0);
    expect(secondQuery.exitCode).toBe(0);
    expect(firstQuery.stderr).toBe("");
    expect(secondQuery.stderr).toBe("");
    expect(secondQuery.stdout).toBe(firstQuery.stdout);
  });

  test("copies complete from the file graph", () => {
    const graph = onlyFunctions(fixture("unresolved"), "tsconfig.json");
    expect(graph.complete).toBe(false);
    expect(graph.nodes.map((node) => node.id)).toEqual(["src/main.ts"]);
  });

  test("places the same nodes in every condition graph", () => {
    const document = functionsOf(fixture("conditions"), "--conditions", "bun", "tsconfig.json");
    expect(document.graphs).toHaveLength(2);
    const first = document.graphs[0]!;
    const second = document.graphs[1]!;
    expect(document.graphs.map((graph) => graph.conditions)).toEqual([null, ["bun"]]);
    expect(second.nodes).toEqual(first.nodes);
    const expectedIds = [
      "src/main.ts",
      "src/runtime-bun.ts",
      "src/runtime-bun.ts#runtimeLabel",
      "src/runtime-node.ts",
      "src/runtime-node.ts#runtimeLabel",
    ];
    expect(first.nodes.map((node) => node.id)).toEqual(expectedIds);
    expect(second.nodes.map((node) => node.id)).toEqual(expectedIds);
  });

  test("resolves calls under each condition set", () => {
    const document = functionsOf(fixture("conditions"), "--conditions", "bun", "tsconfig.json");
    expect(document.graphs.map((graph) => graph.conditions)).toEqual([null, ["bun"]]);
    expect(document.graphs.map((graph) => graph.edges)).toEqual([
      [
        {
          from: "src/main.ts",
          to: "src/runtime-node.ts#runtimeLabel",
          line: 3,
          specifier: "runtimeLabel",
        },
      ],
      [
        {
          from: "src/main.ts",
          to: "src/runtime-bun.ts#runtimeLabel",
          line: 3,
          specifier: "runtimeLabel",
        },
      ],
    ]);
    expect(document.graphs.map((graph) => graph.gaps)).toEqual([[], []]);
  });

  test("adds a line suffix only when two declarations share a path", () => {
    const folder = copyFixture("functions");
    writeFileSync(join(folder, "src/collide.ts"), `${collideLines.join("\n")}\n`);
    const graph = onlyFunctions(folder, "tsconfig.json");
    const laters = graph.nodes.filter(
      (node) => node.name === "later" && node.parent === "src/collide.ts#run",
    );
    expect(laters).toHaveLength(2);
    expect(laters.map((node) => node.id).sort()).toEqual([
      "src/collide.ts#run/later@3",
      "src/collide.ts#run/later@7",
    ]);
    expect(laters.map((node) => node.name)).toEqual(["later", "later"]);
  });

  test("keeps an unnamed container positional", () => {
    const folder = copyFixture("functions");
    writeFileSync(
      join(folder, "src/unnamed.ts"),
      "export const handlers = [\n  { run: () => 1 },\n  { run: () => 2 },\n];\n",
    );
    const graph = onlyFunctions(folder, "tsconfig.json");
    const runs = graph.nodes.filter(
      (node) => node.parent === "src/unnamed.ts" && node.name === "run",
    );
    expect(runs.map((node) => node.id).sort()).toEqual([
      "src/unnamed.ts#run@2",
      "src/unnamed.ts#run@3",
    ]);
  });

  test("unwraps a type-only wrapper at a variable binding", () => {
    const folder = copyFixture("functions");
    writeFileSync(
      join(folder, "src/typed.ts"),
      "export const typed = { task: { run() {} } } satisfies Record<string, unknown>;\n",
    );
    const graph = onlyFunctions(folder, "tsconfig.json");
    expect(graph.nodes.find((node) => node.id === "src/typed.ts#typed/task/run")).toMatchObject({
      id: "src/typed.ts#typed/task/run",
      name: "run",
      kind: "method",
      parent: "src/typed.ts",
    });
    expect(graph.nodes.some((node) => node.id === "src/typed.ts#task/run")).toBe(false);
  });
});

describe("c4yourself query --level functions", () => {
  test("lists a module's direct functions", () => {
    const moduleResult = queryOf(
      fixture("functions"),
      "src/main.ts",
      "--level",
      "functions",
      "tsconfig.json",
    );
    expect(moduleResult.level).toBe("functions");
    const moduleGraph = functionGraph(moduleResult);
    expect(moduleGraph.node).toEqual({
      id: "src/main.ts",
      name: "main.ts",
      parent: null,
      kind: "module",
    });
    expect(moduleGraph.children.map((child) => child.id)).toEqual([
      "src/main.ts#Config/constructor",
      "src/main.ts#Config/get value",
      "src/main.ts#Config/run",
      "src/main.ts#Config/set value",
      "src/main.ts#Holder/handlers/start",
      "src/main.ts#Widget/draw",
      "src/main.ts#handler",
      "src/main.ts#lazy",
      "src/main.ts#load",
      "src/main.ts#pick",
      "src/main.ts#registry/start",
      "src/main.ts#registry/stop",
      "src/main.ts#routes/task/run",
    ]);
    expect(moduleGraph.calls).toEqual([]);
    expect(moduleGraph.calledBy).toEqual([]);
    expect(moduleGraph.gaps).toEqual([]);
    expect(moduleGraph.externals).toEqual([]);
    const loadGraph = functionGraph(
      queryOf(fixture("functions"), "src/main.ts#load", "--level", "functions", "tsconfig.json"),
    );
    expect(loadGraph.node).toEqual({
      id: "src/main.ts#load",
      name: "load",
      parent: "src/main.ts",
      kind: "function",
      line: 5,
      endLine: 14,
    });
    expect(loadGraph.children.map((child) => child.id)).toEqual([
      "src/main.ts#load/later",
      "src/main.ts#load/parse",
    ]);
  });

  test("fails on an id that is not a node", () => {
    const cwd = fixture("functions");
    for (const id of ["src/main.ts#nope", "src/main.ts#Config"]) {
      const result = runQuery(cwd, id, "--level", "functions", "tsconfig.json");
      expect(result.exitCode).toBe(1);
      expect(result.stdout).toBe("");
      expect(result.stderr).not.toBe("");
    }
  });
});
