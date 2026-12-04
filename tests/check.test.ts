import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ConditionGraph, GraphEdge } from "../src/graph/build.ts";
import { findCycles } from "../src/check/cycles.ts";
import { checkImportGraph } from "../src/check/findings.ts";
import { buildImportGraph } from "../src/graph/build.ts";

const cliPath = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const fixturesPath = fileURLToPath(new URL("./fixtures", import.meta.url));
const temporaryFolders: Array<string> = [];

afterAll(() => {
  for (const folder of temporaryFolders) {
    rmSync(folder, { recursive: true, force: true });
  }
});

function fixture(name: string): string {
  return join(fixturesPath, name);
}

function runCheck(cwd: string, ...args: Array<string>) {
  const result = Bun.spawnSync(["bun", cliPath, "check", ...args], { cwd });
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

// Findings for a fixture's c4yourself.json, built the way the command builds them
function findingsOf(name: string, conditionSets: Array<Array<string>> = []) {
  const folder = fixture(name);
  const graph = buildImportGraph({
    tsconfigs: [join(folder, "tsconfig.json")],
    conditionSets: [null, ...conditionSets],
    cwd: folder,
  });
  return checkImportGraph(graph);
}

function stepLines(steps: Array<GraphEdge>): Array<string> {
  return steps.map((step) => `${step.from}:${step.line} ${step.specifier} ${step.kind} ${step.to}`);
}

describe("c4yourself check", () => {
  test("fails on a runtime import cycle and names every step", () => {
    const result = runCheck(fixture("static-cycle"));
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toBe("");
    for (const fact of ["src/a.ts:1", '"./b.js"', "src/b.ts:1", '"./a.js"', "runtime", "default"]) {
      expect(result.stdout).toContain(fact);
    }

    const findings = findingsOf("static-cycle");
    expect(findings.passed).toBe(false);
    expect(findings.runtimeCycles).toHaveLength(1);
    expect(stepLines(findings.runtimeCycles[0]!.steps)).toEqual([
      "src/a.ts:1 ./b.js runtime src/b.ts",
      "src/b.ts:1 ./a.js runtime src/a.ts",
    ]);
    expect(findings.runtimeCycles[0]!.conditions).toEqual([null]);
  });

  test("fails on a re-export cycle", () => {
    expect(runCheck(fixture("re-export-cycle")).exitCode).toBe(1);
    expect(findingsOf("re-export-cycle").runtimeCycles).toHaveLength(1);
  });

  test("fails on a gap", () => {
    const result = runCheck(fixture("unresolved"));
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toContain('"./missing.js"');
    expect(result.stdout).toContain('"#not-mapped"');
    const findings = findingsOf("unresolved");
    expect(findings.gaps.map((gap) => [gap.specifier, gap.reason, gap.conditions])).toEqual([
      ["./missing.js", "unresolved", [null]],
      ["#not-mapped", "unresolved", [null]],
    ]);
  });

  test("reports a cycle closed by a dynamic import() without failing", () => {
    const result = runCheck(fixture("dynamic-cycle"));
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toContain("src/a.ts:2");
    const findings = findingsOf("dynamic-cycle");
    expect(findings.passed).toBe(true);
    expect(findings.runtimeCycles).toEqual([]);
    expect(stepLines(findings.dynamicCycles[0]!.steps)).toEqual([
      "src/a.ts:2 ./b.js dynamic src/b.ts",
      "src/b.ts:1 ./a.js runtime src/a.ts",
    ]);
  });

  test("passes a cycle that needs an erased edge", () => {
    const result = runCheck(fixture("erased-cycle"));
    expect(result.exitCode).toBe(0);
    const findings = findingsOf("erased-cycle");
    expect(findings).toEqual({ passed: true, runtimeCycles: [], gaps: [], dynamicCycles: [] });
  });

  test("names the only condition set a cycle closes in, and lists a shared cycle once", () => {
    const result = runCheck(fixture("condition-cycle"));
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toContain("src/runtime-bun.ts:1");

    const findings = findingsOf("condition-cycle", [["bun"]]);
    expect(
      findings.runtimeCycles.map((cycle) => [stepLines(cycle.steps), cycle.conditions]),
    ).toEqual([
      [
        [
          "src/main.ts:1 #runtime runtime src/runtime-bun.ts",
          "src/runtime-bun.ts:1 ./main.js runtime src/main.ts",
        ],
        [["bun"]],
      ],
      [
        [
          "src/shared-a.ts:1 ./shared-b.js runtime src/shared-b.ts",
          "src/shared-b.ts:1 ./shared-a.js runtime src/shared-a.ts",
        ],
        [null, ["bun"]],
      ],
    ]);
  });

  test("reads the config named by --config, with paths relative to that file", () => {
    const result = runCheck(fixturesPath, "--config", "static-cycle/c4yourself.json");
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toContain("static-cycle/src/a.ts:1");
  });

  test("gives byte-identical output for two runs", () => {
    const first = runCheck(fixture("condition-cycle"));
    const second = runCheck(fixture("condition-cycle"));
    expect(first.stdout).not.toBe("");
    expect(second.stdout).toBe(first.stdout);
  });
});

describe("c4yourself check cycle search", () => {
  function edge(from: string, to: string, kind: GraphEdge["kind"] = "runtime"): GraphEdge {
    return { from, line: 1, specifier: `./${to}`, kind, to };
  }

  function graphOf(edges: Array<GraphEdge>): ConditionGraph {
    const nodes = [...new Set(edges.flatMap((item) => [item.from, item.to]))].sort();
    return { conditions: null, complete: true, nodes, edges, gaps: [], externals: [] };
  }

  test("reports one shortest cycle per component and every file of the component", () => {
    const cycles = findCycles(
      graphOf([edge("a", "b"), edge("a", "d"), edge("b", "c"), edge("c", "a"), edge("d", "a")]),
    );
    expect(cycles.runtime).toHaveLength(1);
    expect(cycles.runtime[0]!.steps.map((step) => step.from)).toEqual(["a", "b", "c"]);
    expect(cycles.runtime[0]!.files).toEqual(["a", "b", "c", "d"]);
  });

  test("reports a file that imports itself", () => {
    expect(findCycles(graphOf([edge("a", "a")])).runtime).toHaveLength(1);
  });

  test("does not report a dynamic cycle when a runtime edge joins the same files", () => {
    const cycles = findCycles(graphOf([edge("a", "b", "dynamic"), edge("a", "b"), edge("b", "a")]));
    expect(cycles.runtime).toHaveLength(1);
    expect(cycles.dynamic).toEqual([]);
  });

  test("reports a dynamic cycle around a runtime cycle as well", () => {
    const cycles = findCycles(
      graphOf([edge("a", "b"), edge("b", "a"), edge("b", "c"), edge("c", "a", "dynamic")]),
    );
    expect(cycles.runtime).toHaveLength(1);
    expect(cycles.dynamic.map((cycle) => cycle.steps.map((step) => step.from))).toEqual([
      ["c", "a", "b"],
    ]);
  });
});

describe("c4yourself check input errors", () => {
  function configFolder(content: string): string {
    const folder = mkdtempSync(join(tmpdir(), "c4yourself-check-"));
    temporaryFolders.push(folder);
    writeFileSync(join(folder, "c4yourself.json"), content);
    return folder;
  }

  test.each([
    ["no config", null],
    ["malformed JSON", "{"],
    ["an array", "[]"],
    ["an unknown key", JSON.stringify({ tsconfigs: ["tsconfig.json"], rules: [] })],
    ["no tsconfigs", JSON.stringify({})],
    ["an empty tsconfig list", JSON.stringify({ tsconfigs: [] })],
    [
      "an empty condition set",
      JSON.stringify({ tsconfigs: ["tsconfig.json"], conditionSets: [[]] }),
    ],
    ["a missing tsconfig", JSON.stringify({ tsconfigs: ["missing.json"] })],
  ])("exits 1 on stderr for %s", (_name, content) => {
    const folder =
      content === null ? mkdtempSync(join(tmpdir(), "c4yourself-check-")) : configFolder(content);
    temporaryFolders.push(folder);
    const result = runCheck(folder);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).not.toBe("");
  });

  test.each([[["--bogus"]], [["extra"]], [["--config", "missing.json"]]])(
    "rejects %p with exit 1 on stderr",
    (args) => {
      const result = runCheck(fixture("static-cycle"), ...args);
      expect(result.exitCode).toBe(1);
      expect(result.stdout).toBe("");
      expect(result.stderr).not.toBe("");
    },
  );

  test("prints help", () => {
    const result = runCheck(fixturesPath, "--help");
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("--config");
  });
});
