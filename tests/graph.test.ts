import { afterAll, describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ConditionGraph, ImportGraph } from "../src/graph/build.ts";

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

function graphOf(cwd: string, ...args: Array<string>): ImportGraph {
  const result = runGraph(cwd, ...args);
  expect(result.stderr).toBe("");
  expect(result.exitCode).toBe(0);
  return JSON.parse(result.stdout);
}

function onlyGraph(cwd: string, ...args: Array<string>): ConditionGraph {
  const graph = graphOf(cwd, ...args);
  expect(graph.graphs).toHaveLength(1);
  return graph.graphs[0]!;
}

function edgeLines(graph: ConditionGraph): Array<string> {
  return graph.edges.map((edge) => `${edge.from} -> ${edge.to} ${edge.kind}`);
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

describe("c4yourself graph", () => {
  test("records a static import cycle as runtime edges", () => {
    const graph = onlyGraph(fixture("static-cycle"), "tsconfig.json");
    expect(graph.nodes).toEqual(["src/a.ts", "src/b.ts"]);
    expect(edgeLines(graph)).toEqual([
      "src/a.ts -> src/b.ts runtime",
      "src/b.ts -> src/a.ts runtime",
    ]);
    expect(graph.complete).toBe(true);
    expect(graph.gaps).toEqual([]);
  });

  test("records re-exports as runtime edges", () => {
    const graph = onlyGraph(fixture("re-export-cycle"), "tsconfig.json");
    expect(edgeLines(graph)).toEqual([
      "src/a.ts -> src/b.ts runtime",
      "src/b.ts -> src/a.ts runtime",
    ]);
  });

  test("records import type, export type and import types as erased edges", () => {
    const graph = onlyGraph(fixture("erased-cycle"), "tsconfig.json");
    expect(edgeLines(graph)).toEqual([
      "src/a.ts -> src/b.ts erased",
      "src/b.ts -> src/c.ts erased",
      "src/b.ts -> src/a.ts erased",
      "src/c.ts -> src/a.ts erased",
    ]);
  });

  test("keeps inline type specifiers as runtime edges only under verbatimModuleSyntax", () => {
    const verbatim = onlyGraph(fixture("inline-type"), "tsconfig.json");
    expect(edgeLines(verbatim)).toEqual([
      "src/a.ts -> src/b.ts runtime",
      "src/b.ts -> src/a.ts runtime",
    ]);
    const elided = onlyGraph(fixture("inline-type"), "tsconfig.elided.json");
    expect(edgeLines(elided)).toEqual([
      "src/a.ts -> src/b.ts erased",
      "src/b.ts -> src/a.ts erased",
    ]);
  });

  test("records import() with a literal specifier as a dynamic edge", () => {
    const graph = onlyGraph(fixture("dynamic-cycle"), "tsconfig.json");
    expect(edgeLines(graph)).toEqual([
      "src/a.ts -> src/b.ts dynamic",
      "src/b.ts -> src/a.ts runtime",
    ]);
  });

  test("records each edge's file, line and specifier, resolving .js specifiers to .ts files", () => {
    const graph = onlyGraph(fixture("dynamic-cycle"), "tsconfig.json");
    expect(graph.edges[0]).toEqual({
      from: "src/a.ts",
      line: 2,
      specifier: "./b.js",
      kind: "dynamic",
      to: "src/b.ts",
    });
  });

  test("gives one graph per condition set without merging exclusive branches", () => {
    const graph = graphOf(fixture("conditions"), "--conditions", "bun", "tsconfig.json");
    expect(graph.graphs.map((conditionGraph) => conditionGraph.conditions)).toEqual([
      null,
      ["bun"],
    ]);
    const [defaultGraph, bunGraph] = graph.graphs;
    expect(edgeLines(defaultGraph!)).toEqual(["src/main.ts -> src/runtime-node.ts runtime"]);
    expect(edgeLines(bunGraph!)).toEqual(["src/main.ts -> src/runtime-bun.ts runtime"]);
  });

  test("reports unresolved relative and # specifiers as gaps", () => {
    const graph = onlyGraph(fixture("unresolved"), "tsconfig.json");
    expect(graph.complete).toBe(false);
    expect(graph.edges).toEqual([]);
    expect(graph.gaps).toEqual([
      {
        from: "src/main.ts",
        line: 1,
        specifier: "./missing.js",
        kind: "runtime",
        reason: "unresolved",
      },
      {
        from: "src/main.ts",
        line: 2,
        specifier: "#not-mapped",
        kind: "runtime",
        reason: "unresolved",
      },
    ]);
  });

  test("reports computed import() and require() specifiers as gaps", () => {
    const graph = onlyGraph(fixture("computed"), "tsconfig.json");
    expect(graph.complete).toBe(false);
    expect(graph.gaps.map((gap) => [gap.line, gap.kind, gap.reason])).toEqual([
      [5, "dynamic", "computed"],
      [6, "dynamic", "computed"],
    ]);
    expect(edgeLines(graph)).toEqual([
      "src/main.ts -> src/target.ts dynamic",
      "src/main.ts -> src/target.ts dynamic",
    ]);
  });

  test("records require() as runtime where it runs at load and dynamic inside a function", () => {
    const graph = onlyGraph(fixture("require-positions"), "tsconfig.json");
    expect(graph.edges.map((edge) => [edge.line, edge.kind])).toEqual([
      [4, "runtime"],
      [5, "dynamic"],
      [6, "runtime"],
      [8, "runtime"],
      [9, "runtime"],
      [11, "runtime"],
      [13, "dynamic"],
      [14, "runtime"],
      [15, "runtime"],
      [16, "dynamic"],
      [22, "dynamic"],
    ]);
  });

  test("lists built-in modules as externals and never runs the project's code", () => {
    const folder = copyFixture("side-effect");
    const graph = onlyGraph(folder, "tsconfig.json");
    expect(existsSync(join(folder, "side-effect-ran.txt"))).toBe(false);
    expect(edgeLines(graph)).toEqual(["src/main.ts -> src/effect.ts runtime"]);
    expect(graph.externals).toEqual([
      { from: "src/effect.ts", line: 1, specifier: "node:fs", kind: "runtime", module: "node:fs" },
    ]);
  });

  test("gives byte-identical output for two runs", () => {
    const first = runGraph(fixture("computed"), "tsconfig.json");
    const second = runGraph(fixture("computed"), "tsconfig.json");
    expect(first.exitCode).toBe(0);
    expect(second.stdout).toBe(first.stdout);
  });
});

describe("c4yourself graph on a workspace", () => {
  const configs = ["packages/app/tsconfig.json", "packages/lib/tsconfig.json"];

  // Links the package the way a workspace install does
  function workspaceCopy(): string {
    const folder = copyFixture("workspace");
    const scope = join(folder, "packages/app/node_modules/@fixture");
    mkdirSync(scope, { recursive: true });
    symlinkSync(join(folder, "packages/lib"), join(scope, "lib"));
    return folder;
  }

  test("maps a paths entry for built declarations back to the package source", () => {
    const graph = onlyGraph(workspaceCopy(), ...configs);
    expect(edgeLines(graph)).toContain("packages/app/src/main.ts -> packages/lib/index.ts runtime");
    expect(graph.nodes.filter((node) => node.includes("/build/"))).toEqual([]);
    expect(graph.complete).toBe(true);
  });

  test("resolves the package name to source when the built declarations are missing", () => {
    const folder = workspaceCopy();
    rmSync(join(folder, "packages/lib/build"), { recursive: true });
    const graph = onlyGraph(folder, ...configs);
    expect(edgeLines(graph)).toContain("packages/app/src/main.ts -> packages/lib/index.ts runtime");
    expect(graph.complete).toBe(true);
  });

  test("reports a built declaration whose source is missing as a gap", () => {
    const folder = workspaceCopy();
    rmSync(join(folder, "packages/lib/index.ts"));
    const graph = onlyGraph(folder, ...configs);
    expect(graph.complete).toBe(false);
    expect(graph.gaps).toEqual([
      {
        from: "packages/app/src/main.ts",
        line: 1,
        specifier: "@fixture/lib",
        kind: "runtime",
        reason: "declaration-without-source",
      },
    ]);
  });
});

describe("c4yourself graph input errors", () => {
  test.each([[[]], [["missing.json"]], [["--conditions", "", "tsconfig.json"]]])(
    "rejects %p with exit 1 on stderr",
    (args) => {
      const result = runGraph(fixture("static-cycle"), ...args);
      expect(result.exitCode).toBe(1);
      expect(result.stdout).toBe("");
      expect(result.stderr).not.toBe("");
    },
  );
});
