import { afterAll, describe, expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildPackageIndex,
  packageOf,
  type AggregatedConditionGraph,
  type AggregatedImportGraph,
} from "../src/graph/aggregate.ts";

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

function fixture(name: string): string {
  return join(fixturesPath, name);
}

// A copy in a temporary folder, next to the shared base tsconfig, for tests that add or remove files
function copyFixture(name: string): string {
  const folder = mkdtempSync(join(tmpdir(), "c4yourself-"));
  temporaryFolders.push(folder);
  cpSync(join(fixturesPath, "tsconfig.base.json"), join(folder, "tsconfig.base.json"));
  cpSync(fixture(name), join(folder, name), { recursive: true });
  return join(folder, name);
}

function aggregateOf(cwd: string, ...args: Array<string>): AggregatedImportGraph {
  const result = runGraph(cwd, "--level", "packages", ...args);
  expect(result.stderr).toBe("");
  expect(result.exitCode).toBe(0);
  return JSON.parse(result.stdout);
}

function onlyAggregate(cwd: string, ...args: Array<string>): AggregatedConditionGraph {
  const graph = aggregateOf(cwd, ...args);
  expect(graph.graphs).toHaveLength(1);
  return graph.graphs[0]!;
}

function nodeById(graph: AggregatedConditionGraph, id: string) {
  const node = graph.nodes.find((candidate) => candidate.id === id);
  expect(node).toBeDefined();
  return node!;
}

function workspaceCopy(): string {
  const folder = copyFixture("workspace");
  const scope = join(folder, "packages/app/node_modules/@fixture");
  mkdirSync(scope, { recursive: true });
  symlinkSync(join(folder, "packages/lib"), join(scope, "lib"));
  return folder;
}

const baseline = `{
  "formatVersion": 1,
  "tsconfigs": [
    "tsconfig.json"
  ],
  "graphs": [
    {
      "conditions": null,
      "complete": true,
      "nodes": [
        "src/a.ts",
        "src/b.ts"
      ],
      "edges": [
        {
          "from": "src/a.ts",
          "line": 1,
          "specifier": "./b.js",
          "kind": "runtime",
          "to": "src/b.ts"
        },
        {
          "from": "src/b.ts",
          "line": 1,
          "specifier": "./a.js",
          "kind": "runtime",
          "to": "src/a.ts"
        }
      ],
      "gaps": [],
      "externals": []
    }
  ]
}
`;

describe("c4yourself graph without --level", () => {
  test("keeps the formatVersion 1 file graph byte for byte", () => {
    const result = runGraph(fixture("static-cycle"), "tsconfig.json");
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe(baseline);
  });
});

describe("c4yourself graph --level packages", () => {
  const configs = ["packages/app/tsconfig.json", "packages/lib/tsconfig.json"];

  test("groups files by package and keeps package boundaries out of the file graph", () => {
    const graph = aggregateOf(workspaceCopy(), ...configs);
    expect(graph.formatVersion).toBe(2);
    expect(graph.level).toBe("packages");
    expect(graph.graphs).toHaveLength(1);
    const conditionGraph = graph.graphs[0]!;
    expect(conditionGraph.complete).toBe(true);
    expect(nodeById(conditionGraph, "packages/app")).toMatchObject({
      name: "@fixture/app",
      fileCount: 1,
    });
    expect(nodeById(conditionGraph, "packages/lib")).toMatchObject({
      name: "@fixture/lib",
      fileCount: 2,
    });
    expect(conditionGraph.edges).toEqual([
      { from: "packages/app", to: "packages/lib", kinds: { runtime: 1, erased: 0, dynamic: 0 } },
    ]);
    expect(conditionGraph.nodes.filter((node) => node.id.includes("build"))).toEqual([]);
    const ids = conditionGraph.nodes.map((node) => node.id);
    expect(ids).toEqual([...ids].sort());
  });

  test("prints byte-identical output for two runs", () => {
    const folder = workspaceCopy();
    const first = runGraph(folder, "--level", "packages", ...configs);
    const second = runGraph(folder, "--level", "packages", ...configs);
    expect(first.exitCode).toBe(0);
    expect(second.stdout).toBe(first.stdout);
  });

  test("names a file directly in the working directory with id .", () => {
    const folder = workspaceCopy();
    const graph = onlyAggregate(join(folder, "packages/lib"), "tsconfig.json");
    expect(nodeById(graph, ".")).toMatchObject({ name: "@fixture/lib", fileCount: 2 });
  });

  test("uses . as the id and name when the working directory has no package.json", () => {
    const graph = onlyAggregate(fixture("static-cycle"), "tsconfig.json");
    expect(nodeById(graph, ".")).toMatchObject({ name: "." });
  });

  test("keeps two packages that share a name apart by id", () => {
    const graph = onlyAggregate(fixture("aggregate-cycles"), "tsconfig.json");
    const shared = graph.nodes
      .filter((node) => node.name === "fixture-shared")
      .map((node) => node.id);
    expect(shared).toEqual(["dynamic", "erased"]);
  });

  test("detects cycles per package over runtime and dynamic edges only", () => {
    const graph = onlyAggregate(fixture("aggregate-cycles"), "tsconfig.json");
    expect(nodeById(graph, "runtime").cyclic).toBe(true);
    expect(nodeById(graph, "erased").cyclic).toBe(false);
    expect(nodeById(graph, "dynamic").cyclic).toBe(true);
    expect(nodeById(graph, "mixed").cyclic).toBe(true);
    expect(nodeById(graph, "leaving-a").cyclic).toBe(false);
    expect(nodeById(graph, "leaving-b").cyclic).toBe(false);
    expect(nodeById(graph, "dynamic").internal).toEqual({ runtime: 0, erased: 0, dynamic: 2 });
    expect(nodeById(graph, "mixed").internal).toEqual({ runtime: 1, erased: 0, dynamic: 1 });
    expect(nodeById(graph, "erased").internal).toEqual({ runtime: 0, erased: 4, dynamic: 0 });
    const edges = graph.edges.map((edge) => `${edge.from}->${edge.to}`);
    expect(edges).toContain("leaving-a->leaving-b");
    expect(edges).toContain("leaving-b->leaving-a");
    for (const edge of graph.edges) {
      expect(edge.kinds).toEqual({ runtime: 1, erased: 0, dynamic: 0 });
    }
  });

  test("rolls gaps up per package by reason", () => {
    const unresolved = onlyAggregate(fixture("unresolved"), "tsconfig.json");
    expect(nodeById(unresolved, ".").gaps).toEqual({
      unresolved: 2,
      computed: 0,
      "declaration-without-source": 0,
    });
    expect(unresolved.complete).toBe(false);

    const computed = onlyAggregate(fixture("computed"), "tsconfig.json");
    expect(nodeById(computed, ".").gaps).toEqual({
      unresolved: 0,
      computed: 2,
      "declaration-without-source": 0,
    });
    expect(computed.complete).toBe(false);

    const folder = workspaceCopy();
    rmSync(join(folder, "packages/lib/index.ts"));
    const workspace = onlyAggregate(folder, ...configs);
    expect(nodeById(workspace, "packages/app").gaps).toEqual({
      unresolved: 0,
      computed: 0,
      "declaration-without-source": 1,
    });
    expect(workspace.complete).toBe(false);
  });

  test("rolls externals up per package and module", () => {
    const graph = onlyAggregate(fixture("side-effect"), "tsconfig.json");
    expect(graph.externals).toEqual([
      { from: ".", module: "node:fs", kinds: { runtime: 1, erased: 0, dynamic: 0 } },
    ]);
  });

  test("rejects unknown levels", () => {
    for (const level of ["bogus", "folders"]) {
      const result = runGraph(fixture("static-cycle"), "--level", level, "tsconfig.json");
      expect(result.exitCode).toBe(1);
      expect(result.stdout).toBe("");
      expect(result.stderr).not.toBe("");
    }
  });

  test("groups files outside the working directory into the . package", () => {
    const index = buildPackageIndex(fixture("static-cycle"), ["src/a.ts", "../shared/x.ts"]);
    expect(packageOf(index, "src/a.ts").id).toBe(".");
    expect(packageOf(index, "../shared/x.ts").id).toBe(".");
  });

  test("fails on an invalid package.json", () => {
    const folder = copyFixture("static-cycle");
    writeFileSync(join(folder, "package.json"), "{ not json");
    const result = runGraph(folder, "--level", "packages", "tsconfig.json");
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("package.json");
  });
});
