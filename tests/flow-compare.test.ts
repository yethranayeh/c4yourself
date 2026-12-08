import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type FlowCompareDocument,
  type FlowCompareGraph,
  type FlowCompareSide,
} from "../src/flow-compare.ts";
import type { FlowDocument, FlowFunctionsDocument, FlowStep } from "../src/flow.ts";

const cliPath = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const fixturesPath = fileURLToPath(new URL("./fixtures", import.meta.url));

function fixture(name: string): string {
  return join(fixturesPath, name);
}

function runFlow(cwd: string, ...args: Array<string>) {
  const result = Bun.spawnSync(["bun", cliPath, "flow", ...args], { cwd });
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

function compareOf(cwd: string, ...args: Array<string>): FlowCompareDocument {
  const result = runFlow(cwd, ...args);
  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
  return JSON.parse(result.stdout);
}

function firstGraph(document: FlowCompareDocument): FlowCompareGraph {
  expect(document.graphs).toHaveLength(1);
  return document.graphs[0]!;
}

const compareArgs = [
  "src/list.ts#listEntry",
  "--compare",
  "src/move.ts#moveEntry",
  "tsconfig.json",
];

const sideA: FlowCompareSide = {
  entry: "src/list.ts#listEntry",
  functions: 6,
  complete: false,
  gaps: [
    {
      kind: "gap",
      depth: 2,
      from: "src/alpha.ts#alpha",
      line: 4,
      specifier: "callback",
      reason: "indirect",
    },
  ],
};

const sideB: FlowCompareSide = {
  entry: "src/move.ts#moveEntry",
  functions: 3,
  complete: true,
  gaps: [],
};

describe("c4yourself flow --compare", () => {
  test("prints the compare document header", () => {
    const document = compareOf(fixture("flow-compare"), ...compareArgs);
    expect(document.formatVersion).toBe(2);
    expect(document.kind).toBe("flow-compare");
    expect(document.level).toBe("functions");
    expect(document.tsconfigs).toEqual(["tsconfig.json"]);
    expect(document.graphs).toHaveLength(1);
    expect(firstGraph(document).conditions).toBeNull();
  });

  test("reports each side's entry, functions, complete and gaps", () => {
    const graph = firstGraph(compareOf(fixture("flow-compare"), ...compareArgs));
    expect(graph.a).toEqual(sideA);
    expect(graph.b).toEqual(sideB);
  });

  test("reports complete from each side's own walk", () => {
    const graph = firstGraph(compareOf(fixture("flow-compare"), ...compareArgs));
    expect(graph.a.complete).toBe(false);
    expect(graph.a.gaps).not.toEqual([]);
    expect(graph.b.complete).toBe(true);
    expect(graph.b.gaps).toEqual([]);
  });

  test("lists each entry at the head of its own difference with a null first", () => {
    const graph = firstGraph(compareOf(fixture("flow-compare"), ...compareArgs));
    expect(graph.onlyA[0]).toEqual({ id: "src/list.ts#listEntry", first: null });
    expect(graph.onlyB[0]).toEqual({ id: "src/move.ts#moveEntry", first: null });
  });

  test("keeps the call that first reached a function, not a later repeated one", () => {
    const graph = firstGraph(compareOf(fixture("flow-compare"), ...compareArgs));
    const alpha = graph.onlyA.find((entry) => entry.id === "src/alpha.ts#alpha");
    expect(alpha?.first).toEqual({
      caller: "src/list.ts#listEntry",
      file: "src/list.ts",
      line: 8,
    });
    const helper = graph.onlyA.find((entry) => entry.id === "src/helper.ts#helper");
    expect(helper?.first).toEqual({
      caller: "src/alpha.ts#alpha",
      file: "src/alpha.ts",
      line: 5,
    });

    const result = runFlow(fixture("flow-compare"), "src/list.ts#listEntry", "tsconfig.json");
    expect(result.exitCode).toBe(0);
    const flow = JSON.parse(result.stdout) as FlowDocument;
    const functions = flow as FlowFunctionsDocument;
    const steps: Array<FlowStep> = functions.graphs[0]!.steps;
    const repeatedHelper = steps.find(
      (step) => step.kind === "call" && step.to === "src/helper.ts#helper" && step.repeated,
    );
    expect(repeatedHelper).toBeDefined();
  });

  test("leaves a function both sides reach out of the differences", () => {
    const graph = firstGraph(compareOf(fixture("flow-compare"), ...compareArgs));
    const onlyAIds = graph.onlyA.map((entry) => entry.id);
    const onlyBIds = graph.onlyB.map((entry) => entry.id);
    expect(graph.shared).toBe(1);
    expect(onlyAIds).not.toContain("src/common.ts#common");
    expect(onlyBIds).not.toContain("src/common.ts#common");
  });

  test("orders the differences by first appearance in the walk", () => {
    const graph = firstGraph(compareOf(fixture("flow-compare"), ...compareArgs));
    expect(graph.onlyA.map((entry) => entry.id)).toEqual([
      "src/list.ts#listEntry",
      "src/zeta.ts#zeta",
      "src/alpha.ts#alpha",
      "src/helper.ts#helper",
      "src/trail.ts#trail",
    ]);
    expect(graph.onlyB.map((entry) => entry.id)).toEqual([
      "src/move.ts#moveEntry",
      "src/beta.ts#beta",
    ]);
  });

  test("rejects compares that cannot be read at the functions level", () => {
    const cwd = fixture("flow-compare");
    const failures: Array<Array<string>> = [
      [
        "src/list.ts#listEntry",
        "--compare",
        "src/move.ts#moveEntry",
        "--level",
        "folders",
        "tsconfig.json",
      ],
      [
        "src/list.ts#listEntry",
        "--compare",
        "src/move.ts#moveEntry",
        "--between",
        "src/list.ts:src/move.ts",
        "tsconfig.json",
      ],
      ["src/list.ts#listEntry", "--compare", "src/nope.ts#nope", "tsconfig.json"],
      ["src/list.ts#listEntry", "tsconfig.json", "--compare"],
    ];
    for (const args of failures) {
      const result = runFlow(cwd, ...args);
      expect(result).toMatchObject({ exitCode: 1, stdout: "" });
      expect(result.stderr).not.toBe("");
    }
  });

  test("prints byte-identical output for two runs", () => {
    const cwd = fixture("flow-compare");
    const firstRun = runFlow(cwd, ...compareArgs);
    const secondRun = runFlow(cwd, ...compareArgs);
    expect(firstRun.exitCode).toBe(0);
    expect(secondRun.exitCode).toBe(0);
    expect(firstRun.stderr).toBe("");
    expect(secondRun.stderr).toBe("");
    expect(secondRun.stdout).toBe(firstRun.stdout);
  });

  test("compares an entry with itself to empty differences", () => {
    const graph = firstGraph(
      compareOf(
        fixture("flow-compare"),
        "src/list.ts#listEntry",
        "--compare",
        "src/list.ts#listEntry",
        "tsconfig.json",
      ),
    );
    expect(graph.onlyA).toEqual([]);
    expect(graph.onlyB).toEqual([]);
    expect(graph.shared).toBe(6);
    expect(graph.a.functions).toBe(6);
    expect(graph.b.functions).toBe(6);
  });
});
