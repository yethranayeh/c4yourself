import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type FlowDocument,
  type FlowFoldersDocument,
  type FlowFunctionsDocument,
  type FlowGraph,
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

function foldersDocument(document: FlowDocument): FlowFoldersDocument {
  expect(document.level).toBe("folders");
  return document as FlowFoldersDocument;
}

function firstGraph(document: FlowDocument): FlowGraph {
  const graphs = functionsDocument(document).graphs;
  expect(graphs).toHaveLength(1);
  return graphs[0]!;
}

describe("c4yourself flow folders", () => {
  test("folds a walk to the folders it crosses in first appearance order", () => {
    const cwd = fixture("flow-folders");
    const document = flowOf(cwd, "src/a/entry.ts#run", "--level", "folders", "tsconfig.json");
    expect(document.kind).toBe("flow");
    expect(document.formatVersion).toBe(2);
    expect(document.tsconfigs).toEqual(["tsconfig.json"]);
    const graphs = foldersDocument(document).graphs;
    expect(graphs).toHaveLength(1);
    const expected = JSON.parse(`{
      "conditions": null, "complete": false, "entry": "src/a/entry.ts#run",
      "pairs": [
        {"index": 1, "from": "src/a", "to": "src/b", "callSites": 2, "first": {"from": "src/a/first.ts#first", "to": "src/b/one.ts#fromB", "file": "src/a/first.ts", "line": 5}},
        {"index": 2, "from": "src/b", "to": "src/a", "callSites": 1, "first": {"from": "src/b/one.ts#fromB", "to": "src/a/back.ts#backToA", "file": "src/b/one.ts", "line": 6}},
        {"index": 3, "from": "src/b", "to": "src/c", "callSites": 1, "first": {"from": "src/b/one.ts#fromB", "to": "src/c/one.ts#deepInC", "file": "src/b/one.ts", "line": 7}},
        {"index": 4, "from": "src/a", "to": "src/c", "callSites": 1, "first": {"from": "src/a/entry.ts#run", "to": "src/c/one.ts#fromC", "file": "src/a/entry.ts", "line": 9}}
      ],
      "internalCallSites": 6,
      "externals": [{"folder": "src/b", "callSites": 1}, {"folder": "src/a", "callSites": 2}],
      "gaps": [
        {"folder": "src/b", "from": "src/b/one.ts#fromB", "file": "src/b/one.ts", "line": 9, "specifier": "callback", "reason": "indirect"},
        {"folder": "src/a", "from": "src/a/first.ts#first", "file": "src/a/first.ts", "line": 7, "specifier": "callback", "reason": "indirect"}
      ]}`);
    expect(graphs[0]).toEqual(expected);
    const steps = firstGraph(flowOf(cwd, "src/a/entry.ts#run", "tsconfig.json")).steps;
    const depthOf = (to: string): number | undefined =>
      steps.find((step) => step.kind === "call" && step.to === to)?.depth;
    expect(depthOf("src/c/one.ts#deepInC")).toBe(3);
    expect(depthOf("src/c/one.ts#fromC")).toBe(1);
    const foldersArgs = ["src/a/entry.ts#run", "--level", "folders", "tsconfig.json"];
    expect(runFlow(cwd, ...foldersArgs).stdout).toBe(runFlow(cwd, ...foldersArgs).stdout);
  });

  test("reports complete false when the walk reaches a gap and true when it reaches none", () => {
    const cwd = fixture("flow-folders");
    const withGap = foldersDocument(
      flowOf(cwd, "src/a/entry.ts#run", "--level", "folders", "tsconfig.json"),
    ).graphs[0]!;
    expect(withGap.complete).toBe(false);
    expect(withGap.gaps).not.toEqual([]);
    const withoutGap = foldersDocument(
      flowOf(cwd, "src/a/other.ts#other", "--level", "folders", "tsconfig.json"),
    ).graphs[0]!;
    expect(withoutGap.complete).toBe(true);
    expect(withoutGap.gaps).toEqual([]);
  });

  test("drills into one pair's call sites", () => {
    const cwd = fixture("flow-folders");
    const document = flowOf(
      cwd,
      "src/a/entry.ts#run",
      "--level",
      "functions",
      "--between",
      "src/a:src/b",
      "tsconfig.json",
    );
    expect(document.level).toBe("functions");
    const functions = functionsDocument(document);
    expect(functions.between).toEqual({ from: "src/a", to: "src/b" });
    const steps = functions.graphs[0]!.steps;
    expect(
      steps.map((step) => [
        step.from,
        step.kind === "call" ? step.to : "",
        step.depth,
        step.line,
        step.specifier,
      ]),
    ).toEqual([
      ["src/a/first.ts#first", "src/b/one.ts#fromB", 2, 5, "fromB"],
      ["src/a/other.ts#other", "src/b/three.ts#fromB2", 2, 4, "fromB2"],
    ]);
    const pair = foldersDocument(
      flowOf(cwd, "src/a/entry.ts#run", "--level", "folders", "tsconfig.json"),
    ).graphs[0]!.pairs[0]!;
    expect(steps.length).toBe(pair.callSites);
    const drillArgs = ["src/a/entry.ts#run", "--between", "src/a:src/b", "tsconfig.json"];
    expect(runFlow(cwd, ...drillArgs).stdout).toBe(runFlow(cwd, ...drillArgs).stdout);
    const inside = functionsDocument(
      flowOf(cwd, "src/a/entry.ts#run", "--between", "src/a:src/a", "tsconfig.json"),
    ).graphs[0]!.steps;
    expect(inside).toHaveLength(5);
    expect(inside.some((step) => step.kind === "call" && step.repeated === true)).toBe(true);
  });

  test("prints a folder graph for each condition set", () => {
    const graphs = foldersDocument(
      flowOf(
        fixture("conditions"),
        "src/main.ts#announce",
        "--level",
        "folders",
        "--conditions",
        "bun",
        "tsconfig.json",
      ),
    ).graphs;
    expect(graphs.map((graph) => graph.conditions)).toEqual([null, ["bun"]]);
    for (const graph of graphs) {
      expect(graph).toMatchObject({ pairs: [], internalCallSites: 1, externals: [], gaps: [] });
    }
  });

  test("rejects --between outside the functions level and without a colon", () => {
    const cwd = fixture("flow-folders");
    for (const args of [
      ["--level", "folders", "--between", "src/a:src/b"],
      ["--between", "src/a"],
    ]) {
      const result = runFlow(cwd, "src/a/entry.ts#run", ...args, "tsconfig.json");
      expect(result).toMatchObject({ exitCode: 1, stdout: "" });
    }
  });

  test("documents the folder view and the drill", () => {
    const result = runFlow(fixture("flow-folders"), "--help");
    expect(result.exitCode).toBe(0);
    const mentions = ["--between", "not its subtree", "first appearance"];
    expect(mentions.every((text) => result.stdout.includes(text))).toBe(true);
  });
});
