import { afterAll, describe, expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildPackageIndex,
  placeInPackage,
  type AggregatedConditionGraph,
  type AggregatedImportGraph,
  type AggregateNode,
} from "../src/graph/aggregate.ts";
import {
  type FolderConditionGraph,
  type FolderImportGraph,
  type FolderNode,
} from "../src/graph/folders.ts";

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

function runFolder(cwd: string, ...args: Array<string>) {
  return runGraph(cwd, "--level", "folders", ...args);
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

function folderOf(cwd: string, ...args: Array<string>): FolderImportGraph {
  const result = runFolder(cwd, ...args);
  expect(result.stderr).toBe("");
  expect(result.exitCode).toBe(0);
  return JSON.parse(result.stdout);
}

function onlyFolder(cwd: string, ...args: Array<string>): FolderConditionGraph {
  const document = folderOf(cwd, ...args);
  expect(document.graphs).toHaveLength(1);
  return document.graphs[0]!;
}

function folderNode(graph: FolderConditionGraph, id: string): FolderNode {
  const node = graph.nodes.find((candidate) => candidate.id === id);
  expect(node).toBeDefined();
  return node!;
}

function packagesOf(cwd: string, ...args: Array<string>): AggregatedImportGraph {
  const result = runGraph(cwd, "--level", "packages", ...args);
  expect(result.stderr).toBe("");
  expect(result.exitCode).toBe(0);
  return JSON.parse(result.stdout);
}

function onlyPackages(cwd: string, ...args: Array<string>): AggregatedConditionGraph {
  const document = packagesOf(cwd, ...args);
  expect(document.graphs).toHaveLength(1);
  return document.graphs[0]!;
}

function workspaceCopy(): string {
  const folder = copyFixture("workspace");
  const scope = join(folder, "packages/app/node_modules/@fixture");
  mkdirSync(scope, { recursive: true });
  symlinkSync(join(folder, "packages/lib"), join(scope, "lib"));
  return folder;
}

const zeroInternal = { runtime: 0, erased: 0, dynamic: 0 };
const runtimeOne = { runtime: 1, erased: 0, dynamic: 0 };

type Kinds = FolderNode["internal"];
type ModuleTotal = { module: string; kinds: Kinds };

function nodesById(graph: FolderConditionGraph): Map<string, FolderNode> {
  return new Map(graph.nodes.map((node) => [node.id, node]));
}

function rootOf(nodes: Map<string, FolderNode>, id: string): string {
  let current = nodes.get(id)!;
  while (current.parent !== null) {
    current = nodes.get(current.parent)!;
  }
  return current.id;
}

function addKinds(target: Kinds, source: Kinds) {
  target.runtime += source.runtime;
  target.erased += source.erased;
  target.dynamic += source.dynamic;
}

function compareModules(left: ModuleTotal, right: ModuleTotal): number {
  if (left.module < right.module) {
    return -1;
  }
  if (left.module > right.module) {
    return 1;
  }
  return 0;
}

function sumByModule(records: Array<{ module: string; kinds: Kinds }>): Array<ModuleTotal> {
  const totals = new Map<string, ModuleTotal>();
  for (const record of records) {
    let total = totals.get(record.module);
    if (total === undefined) {
      total = { module: record.module, kinds: { ...zeroInternal } };
      totals.set(record.module, total);
    }
    addKinds(total.kinds, record.kinds);
  }
  return [...totals.values()].sort(compareModules);
}

function packageNodeById(graph: AggregatedConditionGraph, id: string): AggregateNode {
  const node = graph.nodes.find((candidate) => candidate.id === id);
  expect(node).toBeDefined();
  return node!;
}

function assertRootsMatch(
  folderGraph: FolderConditionGraph,
  packageGraph: AggregatedConditionGraph,
) {
  const roots = folderGraph.nodes.filter((node) => node.parent === null).map((node) => node.id);
  const packageIds = packageGraph.nodes.filter((node) => node.fileCount > 0).map((node) => node.id);
  expect([...roots].sort()).toEqual([...packageIds].sort());
  for (const id of packageIds) {
    const packageNode = packageNodeById(packageGraph, id);
    const root = folderNode(folderGraph, id);
    expect(root.fileCount).toBe(packageNode.fileCount);
    expect(root.gaps).toEqual(packageNode.gaps);
    expect(root.internal).toEqual(packageNode.internal);
  }
}

function assertEdgesStayInRoot(folderGraph: FolderConditionGraph, nodes: Map<string, FolderNode>) {
  for (const edge of folderGraph.edges) {
    expect(rootOf(nodes, edge.from)).toBe(rootOf(nodes, edge.to));
  }
}

type ExternalContext = { nodes: Map<string, FolderNode>; id: string };

function assertExternalTotals(
  folderGraph: FolderConditionGraph,
  packageGraph: AggregatedConditionGraph,
  context: ExternalContext,
) {
  const { nodes, id } = context;
  const expected = sumByModule(packageGraph.externals.filter((record) => record.from === id));
  const underRoot = folderGraph.externals.filter((record) => rootOf(nodes, record.from) === id);
  expect(sumByModule(underRoot)).toEqual(expected);
}

function assertCoherent(folderDocument: FolderImportGraph, packageDocument: AggregatedImportGraph) {
  expect(folderDocument.graphs).toHaveLength(1);
  expect(packageDocument.graphs).toHaveLength(1);
  const folderGraph = folderDocument.graphs[0]!;
  const packageGraph = packageDocument.graphs[0]!;
  const nodes = nodesById(folderGraph);
  assertRootsMatch(folderGraph, packageGraph);
  assertEdgesStayInRoot(folderGraph, nodes);
  for (const packageNode of packageGraph.nodes) {
    if (packageNode.fileCount > 0) {
      assertExternalTotals(folderGraph, packageGraph, { nodes, id: packageNode.id });
    }
  }
}

describe("c4yourself graph --level folders", () => {
  test("builds one folder tree with per-folder counts", () => {
    const document = folderOf(fixture("folder-tree"), "tsconfig.json");
    expect(document.formatVersion).toBe(2);
    expect(document.level).toBe("folders");
    expect(document.tsconfigs).toEqual(["tsconfig.json"]);
    expect(document.graphs).toHaveLength(1);
    const graph = document.graphs[0]!;
    expect(graph.conditions).toBeNull();
    expect(graph.complete).toBe(true);
    expect(graph.nodes.map((node) => node.id)).toEqual([
      ".",
      "src",
      "src/a",
      "src/a/deep",
      "src/b",
      "src/b/deep",
    ]);
    expect(folderNode(graph, ".")).toMatchObject({
      name: "fixture-folder-tree",
      parent: null,
      fileCount: 2,
      internal: runtimeOne,
    });
    expect(folderNode(graph, "src")).toMatchObject({
      name: "src",
      parent: ".",
      fileCount: 2,
      internal: runtimeOne,
    });
    expect(folderNode(graph, "src/a")).toMatchObject({
      parent: "src",
      fileCount: 1,
    });
    expect(folderNode(graph, "src/a/deep")).toMatchObject({
      parent: "src/a",
      fileCount: 1,
    });
    expect(folderNode(graph, "src/b")).toMatchObject({
      parent: "src",
      fileCount: 1,
    });
    expect(folderNode(graph, "src/b/deep")).toMatchObject({
      parent: "src/b",
      fileCount: 1,
    });
    expect(graph.edges).toEqual([{ from: "src/a", to: "src/b", kinds: runtimeOne }]);
  });

  test("makes each nested package its own root with no folder edge between them", () => {
    const graph = onlyFolder(fixture("nested-package"), "tsconfig.json");
    expect(graph.nodes).toHaveLength(2);
    expect(folderNode(graph, "outer")).toMatchObject({
      name: "outer",
      parent: null,
      fileCount: 1,
      internal: zeroInternal,
    });
    expect(folderNode(graph, "outer/inner")).toMatchObject({
      name: "inner",
      parent: null,
      fileCount: 1,
      internal: zeroInternal,
    });
    expect(graph.edges).toEqual([]);
    const packages = onlyPackages(fixture("nested-package"), "tsconfig.json");
    expect(packages.edges).toEqual([{ from: "outer", to: "outer/inner", kinds: runtimeOne }]);
  });

  test("builds a folder tree per workspace package", () => {
    const folder = workspaceCopy();
    const configs = ["packages/app/tsconfig.json", "packages/lib/tsconfig.json"];
    const graph = onlyFolder(folder, ...configs);
    expect(graph.nodes.map((node) => node.id)).toEqual([
      "packages/app",
      "packages/app/src",
      "packages/lib",
      "packages/lib/src",
    ]);
    expect(folderNode(graph, "packages/app")).toMatchObject({
      name: "@fixture/app",
      parent: null,
      fileCount: 1,
    });
    expect(folderNode(graph, "packages/app/src")).toMatchObject({
      parent: "packages/app",
      fileCount: 1,
    });
    expect(folderNode(graph, "packages/lib")).toMatchObject({
      name: "@fixture/lib",
      parent: null,
      fileCount: 2,
    });
    expect(folderNode(graph, "packages/lib/src")).toMatchObject({
      parent: "packages/lib",
      fileCount: 1,
    });
    expect(graph.edges).toEqual([
      { from: "packages/lib", to: "packages/lib/src", kinds: runtimeOne },
    ]);
  });

  test("counts a cycle inside one folder as internal and draws no edge", () => {
    const graph = onlyFolder(fixture("static-cycle"), "tsconfig.json");
    expect(graph.nodes.map((node) => node.id)).toEqual([".", "src"]);
    expect(folderNode(graph, ".")).toMatchObject({
      name: ".",
      parent: null,
      fileCount: 2,
      internal: { runtime: 2, erased: 0, dynamic: 0 },
    });
    expect(folderNode(graph, "src")).toMatchObject({
      parent: ".",
      fileCount: 2,
      internal: { runtime: 2, erased: 0, dynamic: 0 },
    });
    expect(graph.edges).toEqual([]);
  });

  test("agrees with the packages level on workspace and nested-package", () => {
    const folder = workspaceCopy();
    const configs = ["packages/app/tsconfig.json", "packages/lib/tsconfig.json"];
    assertCoherent(folderOf(folder, ...configs), packagesOf(folder, ...configs));
    const nested = fixture("nested-package");
    assertCoherent(folderOf(nested, "tsconfig.json"), packagesOf(nested, "tsconfig.json"));
  });

  test("attaches an external to the file's immediate folder", () => {
    const graph = onlyFolder(fixture("side-effect"), "tsconfig.json");
    expect(graph.externals).toEqual([{ from: "src", module: "node:fs", kinds: runtimeOne }]);
    const nodes = nodesById(graph);
    const underRoot = graph.externals.filter((record) => rootOf(nodes, record.from) === ".");
    const runtime = underRoot
      .filter((record) => record.module === "node:fs")
      .reduce((sum, record) => sum + record.kinds.runtime, 0);
    expect(runtime).toBe(1);
  });

  test("places files outside the working directory in the . root", () => {
    const index = buildPackageIndex(fixture("static-cycle"), ["src/a.ts", "../shared/x.ts"]);
    expect(placeInPackage(index, "../shared/x.ts")).toEqual({
      package: { id: ".", name: "." },
      folder: ".",
    });
    expect(placeInPackage(index, "src/a.ts")).toEqual({
      package: { id: ".", name: "." },
      folder: "src",
    });
  });

  test("prints byte-identical output for two runs", () => {
    const folder = workspaceCopy();
    const configs = ["packages/app/tsconfig.json", "packages/lib/tsconfig.json"];
    const first = runFolder(folder, ...configs);
    const second = runFolder(folder, ...configs);
    expect(first.exitCode).toBe(0);
    expect(second.exitCode).toBe(0);
    expect(second.stdout).toBe(first.stdout);
  });

  test("rejects unknown levels", () => {
    const folders = runFolder(fixture("static-cycle"), "tsconfig.json");
    expect(folders.exitCode).toBe(0);
    expect(folders.stdout).not.toBe("");
    const bogus = runGraph(fixture("static-cycle"), "--level", "bogus", "tsconfig.json");
    expect(bogus.exitCode).toBe(1);
    expect(bogus.stdout).toBe("");
    expect(bogus.stderr).not.toBe("");
  });
});
