import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type FlowDocument,
  type FlowFunctionsDocument,
  type FlowGraph,
  type FlowStep,
} from "../src/flow.ts";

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

function flowOf(cwd: string, ...args: Array<string>): FlowDocument {
  const result = runFlow(cwd, ...args);
  expect(result.exitCode).toBe(0);
  expect(result.stderr).toBe("");
  return JSON.parse(result.stdout);
}

function functionsDocument(document: FlowDocument): FlowFunctionsDocument {
  expect(document.level).toBe("functions");
  return document as FlowFunctionsDocument;
}

function firstGraph(document: FlowDocument): FlowGraph {
  const graphs = functionsDocument(document).graphs;
  expect(graphs).toHaveLength(1);
  return graphs[0]!;
}

const nestedTopSteps: Array<FlowStep> = [
  {
    kind: "call",
    depth: 1,
    from: "src/nested.ts#top",
    to: "src/nested.ts#sink",
    line: 12,
    specifier: "sink",
  },
  {
    kind: "gap",
    depth: 2,
    from: "src/nested.ts#sink",
    line: 6,
    specifier: "callback",
    reason: "indirect",
  },
  {
    kind: "external",
    depth: 2,
    from: "src/nested.ts#sink",
    line: 7,
    specifier: "Math.max",
  },
  {
    kind: "call",
    depth: 2,
    from: "src/nested.ts#sink",
    to: "src/nested.ts#leaf",
    line: 8,
    specifier: "leaf",
  },
];

describe("c4yourself flow", () => {
  test("walks two levels from the entry call", () => {
    const document = flowOf(fixture("flow"), "src/nested.ts#top", "tsconfig.json");
    expect(document.formatVersion).toBe(2);
    expect(document.kind).toBe("flow");
    expect(document.level).toBe("functions");
    expect(document.tsconfigs).toEqual(["tsconfig.json"]);
    const graph = firstGraph(document);
    expect(graph.conditions).toBeNull();
    expect(graph.complete).toBe(false);
    expect(graph.entry).toBe("src/nested.ts#top");
    expect(graph.steps).toEqual(nestedTopSteps);
  });

  test("reports complete false when the walk reaches a gap and true when it reaches none", () => {
    const cwd = fixture("flow");
    expect(firstGraph(flowOf(cwd, "src/nested.ts#top", "tsconfig.json")).complete).toBe(false);
    expect(firstGraph(flowOf(cwd, "src/diamond.ts#diamondEntry", "tsconfig.json")).complete).toBe(
      true,
    );
  });

  test("strips one leading ./ from the entry", () => {
    const document = flowOf(fixture("flow"), "./src/nested.ts#top", "tsconfig.json");
    const graph = firstGraph(document);
    expect(graph.entry).toBe("src/nested.ts#top");
    expect(graph.steps).toEqual(nestedTopSteps);
  });

  test("marks a call back into the walk as repeated", () => {
    const graph = firstGraph(flowOf(fixture("flow"), "src/cycle.ts#cycleEntry", "tsconfig.json"));
    expect(graph.steps).toEqual([
      {
        kind: "call",
        depth: 1,
        from: "src/cycle.ts#cycleEntry",
        to: "src/cycle.ts#ping",
        line: 13,
        specifier: "ping",
      },
      {
        kind: "call",
        depth: 2,
        from: "src/cycle.ts#ping",
        to: "src/cycle.ts#pong",
        line: 5,
        specifier: "pong",
      },
      {
        kind: "call",
        depth: 3,
        from: "src/cycle.ts#pong",
        to: "src/cycle.ts#ping",
        line: 9,
        specifier: "ping",
        repeated: true,
      },
    ]);
  });

  test("marks a shared target repeated only after its first visit", () => {
    const graph = firstGraph(
      flowOf(fixture("flow"), "src/diamond.ts#diamondEntry", "tsconfig.json"),
    );
    expect(graph.steps).toEqual([
      {
        kind: "call",
        depth: 1,
        from: "src/diamond.ts#diamondEntry",
        to: "src/diamond.ts#left",
        line: 14,
        specifier: "left",
      },
      {
        kind: "call",
        depth: 2,
        from: "src/diamond.ts#left",
        to: "src/diamond.ts#shared",
        line: 6,
        specifier: "shared",
      },
      {
        kind: "call",
        depth: 1,
        from: "src/diamond.ts#diamondEntry",
        to: "src/diamond.ts#right",
        line: 15,
        specifier: "right",
      },
      {
        kind: "call",
        depth: 2,
        from: "src/diamond.ts#right",
        to: "src/diamond.ts#shared",
        line: 10,
        specifier: "shared",
        repeated: true,
      },
      {
        kind: "call",
        depth: 1,
        from: "src/diamond.ts#diamondEntry",
        to: "src/diamond.ts#shared",
        line: 16,
        specifier: "shared",
        repeated: true,
      },
    ]);
    expect(graph.steps[1]).not.toHaveProperty("repeated");
    expect(graph.steps[3]).toHaveProperty("repeated");
    expect(graph.steps[4]).toHaveProperty("repeated");
  });

  test("finishes the left subtree before the right step", () => {
    const graph = firstGraph(
      flowOf(fixture("flow"), "src/diamond.ts#diamondEntry", "tsconfig.json"),
    );
    const triples = graph.steps.map((step) => [
      step.depth,
      step.from,
      step.kind === "call" ? step.to : null,
    ]);
    expect(triples).toEqual([
      [1, "src/diamond.ts#diamondEntry", "src/diamond.ts#left"],
      [2, "src/diamond.ts#left", "src/diamond.ts#shared"],
      [1, "src/diamond.ts#diamondEntry", "src/diamond.ts#right"],
      [2, "src/diamond.ts#right", "src/diamond.ts#shared"],
      [1, "src/diamond.ts#diamondEntry", "src/diamond.ts#shared"],
    ]);
  });

  test("walks a nested function after its caller", () => {
    const graph = firstGraph(flowOf(fixture("calls"), "./src/a.ts#outer", "tsconfig.json"));
    expect(graph.entry).toBe("src/a.ts#outer");
    expect(graph.steps).toEqual([
      {
        kind: "call",
        depth: 1,
        from: "src/a.ts#outer",
        to: "src/a.ts#outer/inner",
        line: 64,
        specifier: "inner",
      },
      {
        kind: "call",
        depth: 2,
        from: "src/a.ts#outer/inner",
        to: "src/a.ts#local",
        line: 63,
        specifier: "local",
      },
    ]);
  });

  test("keeps externals and gaps at the caller's depth", () => {
    const graph = firstGraph(flowOf(fixture("calls"), "src/a.ts#external", "tsconfig.json"));
    expect(graph.steps).toEqual([
      {
        kind: "external",
        depth: 1,
        from: "src/a.ts#external",
        line: 72,
        specifier: "Math.max",
      },
      {
        kind: "external",
        depth: 1,
        from: "src/a.ts#external",
        line: 72,
        specifier: "readFileSync",
      },
      {
        kind: "gap",
        depth: 1,
        from: "src/a.ts#external",
        line: 72,
        specifier: "readPort",
        reason: "declaration-without-source",
      },
    ]);
  });

  test("fails on a module and on an unknown function", () => {
    const cwd = fixture("flow");
    for (const entry of ["src/nested.ts", "src/nested.ts#nope"]) {
      const result = runFlow(cwd, entry, "tsconfig.json");
      expect(result.exitCode).toBe(1);
      expect(result.stdout).toBe("");
      expect(result.stderr).not.toBe("");
    }
  });

  test("prints byte-identical output for two runs", () => {
    const cwd = fixture("flow");
    const firstRun = runFlow(cwd, "src/diamond.ts#diamondEntry", "tsconfig.json");
    const secondRun = runFlow(cwd, "src/diamond.ts#diamondEntry", "tsconfig.json");
    expect(firstRun.exitCode).toBe(0);
    expect(secondRun.exitCode).toBe(0);
    expect(firstRun.stderr).toBe("");
    expect(secondRun.stderr).toBe("");
    expect(secondRun.stdout).toBe(firstRun.stdout);
  });

  test("emits one flow per condition set", () => {
    const document = flowOf(
      fixture("conditions"),
      "src/main.ts#announce",
      "--conditions",
      "bun",
      "tsconfig.json",
    );
    const functions = functionsDocument(document);
    expect(functions.graphs.map((graph) => graph.conditions)).toEqual([null, ["bun"]]);
    expect(functions.graphs.map((graph) => graph.steps)).toEqual([
      [
        {
          kind: "call",
          depth: 1,
          from: "src/main.ts#announce",
          to: "src/runtime-node.ts#runtimeLabel",
          line: 6,
          specifier: "runtimeLabel",
        },
      ],
      [
        {
          kind: "call",
          depth: 1,
          from: "src/main.ts#announce",
          to: "src/runtime-bun.ts#runtimeLabel",
          line: 6,
          specifier: "runtimeLabel",
        },
      ],
    ]);
  });

  test("rejects an unknown level", () => {
    const cwd = fixture("flow-folders");
    const result = runFlow(cwd, "src/a/entry.ts#run", "--level", "packages", "tsconfig.json");
    expect(result).toMatchObject({ exitCode: 1, stdout: "" });
    expect(result.stderr).toContain("functions");
    expect(result.stderr).toContain("folders");
  });
});
