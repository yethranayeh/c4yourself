import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type FunctionImportGraph } from "../src/graph/functions.ts";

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

function fixture(name: string): string {
  return join(fixturesPath, name);
}

function functionsOf(cwd: string, ...args: Array<string>): FunctionImportGraph {
  const result = runGraph(cwd, "--level", "functions", ...args);
  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
  return JSON.parse(result.stdout);
}

describe("c4yourself graph --level functions (conditions)", () => {
  test("places the same nodes in every condition graph", () => {
    const document = functionsOf(fixture("conditions"), "--conditions", "bun", "tsconfig.json");
    expect(document.graphs).toHaveLength(2);
    const first = document.graphs[0]!;
    const second = document.graphs[1]!;
    expect(document.graphs.map((graph) => graph.conditions)).toEqual([null, ["bun"]]);
    expect(second.nodes).toEqual(first.nodes);
    const expectedIds = [
      "src/main.ts",
      "src/main.ts#announce",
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
        {
          from: "src/main.ts#announce",
          to: "src/runtime-node.ts#runtimeLabel",
          line: 6,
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
        {
          from: "src/main.ts#announce",
          to: "src/runtime-bun.ts#runtimeLabel",
          line: 6,
          specifier: "runtimeLabel",
        },
      ],
    ]);
    expect(document.graphs.map((graph) => graph.gaps)).toEqual([[], []]);
  });
});
