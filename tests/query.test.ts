import { afterAll, describe, expect, test } from "bun:test";
import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  queryNeighbours,
  type FileNeighbourGraph,
  type FolderNeighbourGraph,
  type NeighbourEdge,
  type NeighbourQuery,
  type PackageNeighbourGraph,
  type SiteEdge,
  type SiteExternal,
  type SiteGap,
  type SiteIncomingEdge,
} from "../src/index.ts";
import { aggregateImportGraph, type AggregatedImportGraph } from "../src/graph/aggregate.ts";
import { aggregateFolderGraph } from "../src/graph/folders.ts";
import { buildImportGraph, type ConditionGraph, type ImportGraph } from "../src/graph/build.ts";

const cliPath = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const fixturesPath = fileURLToPath(new URL("./fixtures", import.meta.url));
const temporaryFolders: Array<string> = [];
const workspaceConfigs = ["packages/app/tsconfig.json", "packages/lib/tsconfig.json"];

afterAll(() => {
  for (const folder of temporaryFolders) {
    rmSync(folder, { recursive: true, force: true });
  }
});

function fixture(name: string): string {
  return join(fixturesPath, name);
}

// A copy in a temporary folder, next to the shared base tsconfig, so the workspace symlink can be added
function copyFixture(name: string): string {
  const folder = mkdtempSync(join(tmpdir(), "c4yourself-"));
  temporaryFolders.push(folder);
  cpSync(join(fixturesPath, "tsconfig.base.json"), join(folder, "tsconfig.base.json"));
  cpSync(fixture(name), join(folder, name), { recursive: true });
  return join(folder, name);
}

function workspaceCopy(): string {
  const folder = copyFixture("workspace");
  const scope = join(folder, "packages/app/node_modules/@fixture");
  mkdirSync(scope, { recursive: true });
  symlinkSync(join(folder, "packages/lib"), join(scope, "lib"));
  return folder;
}

function runQuery(cwd: string, ...args: Array<string>) {
  const result = Bun.spawnSync(["bun", cliPath, "query", ...args], { cwd });
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

function runGraph(cwd: string, ...args: Array<string>) {
  const result = Bun.spawnSync(["bun", cliPath, "graph", ...args], { cwd });
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

function queryOf(cwd: string, ...args: Array<string>): NeighbourQuery {
  const result = runQuery(cwd, ...args);
  expect(result.stderr).toBe("");
  expect(result.exitCode).toBe(0);
  return JSON.parse(result.stdout);
}

function fileGraph(result: NeighbourQuery): FileNeighbourGraph {
  expect(result.graphs).toHaveLength(1);
  return result.graphs[0] as FileNeighbourGraph;
}

function packageGraph(result: NeighbourQuery): PackageNeighbourGraph {
  expect(result.graphs).toHaveLength(1);
  return result.graphs[0] as PackageNeighbourGraph;
}

function folderGraph(result: NeighbourQuery): FolderNeighbourGraph {
  expect(result.graphs).toHaveLength(1);
  return result.graphs[0] as FolderNeighbourGraph;
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeys);
  }
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      sorted[key] = sortKeys(record[key]);
    }
    return sorted;
  }
  return value;
}

// Canonical JSON per record, sorted, so the comparison ignores the query's internal ordering
function sorted(records: Array<unknown>): Array<string> {
  return records.map((record) => JSON.stringify(sortKeys(record))).sort();
}

function fileImports(document: ConditionGraph, id: string): Array<SiteEdge> {
  return document.edges
    .filter((edge) => edge.from === id)
    .map((edge) => ({ to: edge.to, specifier: edge.specifier, line: edge.line, kind: edge.kind }));
}

function fileImportedBy(document: ConditionGraph, id: string): Array<SiteIncomingEdge> {
  return document.edges
    .filter((edge) => edge.to === id)
    .map((edge) => ({
      from: edge.from,
      specifier: edge.specifier,
      line: edge.line,
      kind: edge.kind,
    }));
}

function fileExternals(document: ConditionGraph, id: string): Array<SiteExternal> {
  return document.externals
    .filter((external) => external.from === id)
    .map((external) => ({
      module: external.module,
      specifier: external.specifier,
      line: external.line,
      kind: external.kind,
    }));
}

function fileGaps(document: ConditionGraph, id: string): Array<SiteGap> {
  return document.gaps
    .filter((gap) => gap.from === id)
    .map((gap) => ({
      specifier: gap.specifier,
      line: gap.line,
      kind: gap.kind,
      reason: gap.reason,
    }));
}

type SourceEdge = { from: string; to: string; kinds: NeighbourEdge["kinds"] };
type SourceExternal = { from: string; module: string; kinds: NeighbourEdge["kinds"] };

function neighbourImports(edges: Array<SourceEdge>, id: string): Array<NeighbourEdge> {
  return edges
    .filter((edge) => edge.from === id)
    .map((edge) => ({ id: edge.to, kinds: edge.kinds }));
}

function neighbourImportedBy(edges: Array<SourceEdge>, id: string): Array<NeighbourEdge> {
  return edges
    .filter((edge) => edge.to === id)
    .map((edge) => ({ id: edge.from, kinds: edge.kinds }));
}

function neighbourExternals(
  externals: Array<SourceExternal>,
  id: string,
): Array<{ module: string; kinds: NeighbourEdge["kinds"] }> {
  return externals
    .filter((external) => external.from === id)
    .map((external) => ({ module: external.module, kinds: external.kinds }));
}

function expectFileProjection(graph: ImportGraph, tsconfigs: Array<string>, cwd: string) {
  const document = graph.graphs[0]!;
  for (const id of document.nodes) {
    const actual = fileGraph(
      queryNeighbours({ tsconfigs, conditionSets: [null], node: id, level: "files", cwd }),
    );
    expect(actual.conditions).toEqual(document.conditions);
    expect(actual.complete).toBe(document.complete);
    expect(actual.node).toEqual({ id });
    expect(sorted(actual.imports)).toEqual(sorted(fileImports(document, id)));
    expect(sorted(actual.importedBy)).toEqual(sorted(fileImportedBy(document, id)));
    expect(sorted(actual.externals)).toEqual(sorted(fileExternals(document, id)));
    expect(sorted(actual.gaps)).toEqual(sorted(fileGaps(document, id)));
  }
}

function expectPackageProjection(graph: ImportGraph, tsconfigs: Array<string>, cwd: string) {
  const document = aggregateImportGraph(graph, cwd).graphs[0]!;
  for (const node of document.nodes) {
    const actual = packageGraph(
      queryNeighbours({ tsconfigs, conditionSets: [null], node: node.id, level: "packages", cwd }),
    );
    expect(actual.conditions).toEqual(document.conditions);
    expect(actual.complete).toBe(document.complete);
    expect(actual.node).toEqual(node);
    expect(sorted(actual.imports)).toEqual(sorted(neighbourImports(document.edges, node.id)));
    expect(sorted(actual.importedBy)).toEqual(sorted(neighbourImportedBy(document.edges, node.id)));
    expect(sorted(actual.externals)).toEqual(
      sorted(neighbourExternals(document.externals, node.id)),
    );
  }
}

function expectFolderProjection(graph: ImportGraph, tsconfigs: Array<string>, cwd: string) {
  const document = aggregateFolderGraph(graph, cwd).graphs[0]!;
  for (const node of document.nodes) {
    const actual = folderGraph(
      queryNeighbours({ tsconfigs, conditionSets: [null], node: node.id, level: "folders", cwd }),
    );
    expect(actual.conditions).toEqual(document.conditions);
    expect(actual.complete).toBe(document.complete);
    expect(actual.node).toEqual(node);
    expect(sorted(actual.children)).toEqual(
      sorted(document.nodes.filter((candidate) => candidate.parent === node.id)),
    );
    expect(sorted(actual.imports)).toEqual(sorted(neighbourImports(document.edges, node.id)));
    expect(sorted(actual.importedBy)).toEqual(sorted(neighbourImportedBy(document.edges, node.id)));
    expect(sorted(actual.externals)).toEqual(
      sorted(neighbourExternals(document.externals, node.id)),
    );
  }
}

type ProjectionCase = { name: string; tsconfigs: Array<string>; workspace: boolean };

const projectionCases: Array<ProjectionCase> = [
  { name: "folder-tree", tsconfigs: ["tsconfig.json"], workspace: false },
  { name: "nested-package", tsconfigs: ["tsconfig.json"], workspace: false },
  { name: "workspace", tsconfigs: workspaceConfigs, workspace: true },
  { name: "side-effect", tsconfigs: ["tsconfig.json"], workspace: false },
  { name: "static-cycle", tsconfigs: ["tsconfig.json"], workspace: false },
  { name: "conditions", tsconfigs: ["tsconfig.json"], workspace: false },
  { name: "aggregate-cycles", tsconfigs: ["tsconfig.json"], workspace: false },
];

describe("queryNeighbours", () => {
  test("projects every document node at every level", () => {
    for (const projectionCase of projectionCases) {
      const cwd = projectionCase.workspace ? workspaceCopy() : fixture(projectionCase.name);
      const graph = buildImportGraph({
        tsconfigs: projectionCase.tsconfigs.map((tsconfig) => join(cwd, tsconfig)),
        conditionSets: [null],
        cwd,
      });
      expectFileProjection(graph, projectionCase.tsconfigs, cwd);
      expectPackageProjection(graph, projectionCase.tsconfigs, cwd);
      expectFolderProjection(graph, projectionCase.tsconfigs, cwd);
    }
  }, 120000);
});

describe("c4yourself query --level files", () => {
  test("lists a file's import sites, externals and gaps", () => {
    const result = queryOf(fixture("folder-tree"), "src/a/deep/x.ts", "tsconfig.json");
    expect(result.formatVersion).toBe(2);
    expect(result.kind).toBe("neighbours");
    expect(result.level).toBe("files");
    expect(result.tsconfigs).toEqual(["tsconfig.json"]);
    expect(fileGraph(result)).toEqual({
      conditions: null,
      complete: true,
      node: { id: "src/a/deep/x.ts" },
      imports: [
        { to: "src/b/deep/y.ts", specifier: "../../b/deep/y.js", line: 1, kind: "runtime" },
      ],
      importedBy: [],
      externals: [],
      gaps: [],
    });

    const incoming = queryOf(fixture("folder-tree"), "src/b/deep/y.ts", "tsconfig.json");
    expect(fileGraph(incoming).importedBy).toEqual([
      { from: "src/a/deep/x.ts", specifier: "../../b/deep/y.js", line: 1, kind: "runtime" },
    ]);
  });

  test("reports unresolved imports as gaps", () => {
    const graph = fileGraph(queryOf(fixture("unresolved"), "src/main.ts", "tsconfig.json"));
    expect(graph.complete).toBe(false);
    const expected: Array<SiteGap> = [
      { specifier: "./missing.js", line: 1, kind: "runtime", reason: "unresolved" },
      { specifier: "#not-mapped", line: 2, kind: "runtime", reason: "unresolved" },
    ];
    expect(sorted(graph.gaps)).toEqual(sorted(expected));
  });

  test("emits one graph per condition set, resolving each one", () => {
    const result = queryOf(
      fixture("conditions"),
      "src/main.ts",
      "--conditions",
      "bun",
      "tsconfig.json",
    );
    expect(result.graphs).toHaveLength(2);
    const first = result.graphs[0] as FileNeighbourGraph;
    const second = result.graphs[1] as FileNeighbourGraph;
    expect(first.conditions).toBeNull();
    expect(second.conditions).toEqual(["bun"]);
    expect(first.imports).toEqual([
      { to: "src/runtime-node.ts", specifier: "#runtime", line: 1, kind: "runtime" },
    ]);
    expect(second.imports).toEqual([
      { to: "src/runtime-bun.ts", specifier: "#runtime", line: 1, kind: "runtime" },
    ]);
  });
});

describe("c4yourself query --level folders", () => {
  test("lists a folder's children and edges", () => {
    const top = folderGraph(
      queryOf(fixture("folder-tree"), "src", "--level", "folders", "tsconfig.json"),
    );
    expect(top.children.map((child) => child.id)).toEqual(["src/a", "src/b"]);
    expect(top.imports).toEqual([]);
    expect(top.importedBy).toEqual([]);

    const inner = folderGraph(
      queryOf(fixture("folder-tree"), "src/a", "--level", "folders", "tsconfig.json"),
    );
    expect(inner.imports).toEqual([{ id: "src/b", kinds: { runtime: 1, erased: 0, dynamic: 0 } }]);
    expect(inner.children.map((child) => child.id)).toEqual(["src/a/deep"]);
  });

  test("keeps a nested package out of its parent folder's children", () => {
    const result = queryOf(
      fixture("nested-package"),
      "outer",
      "--level",
      "folders",
      "tsconfig.json",
    );
    expect(folderGraph(result).children).toEqual([]);
  });
});

describe("c4yourself query --level packages", () => {
  test("returns the document's own node record", () => {
    const cwd = workspaceCopy();
    const run = runGraph(cwd, "--level", "packages", ...workspaceConfigs);
    expect(run.exitCode).toBe(0);
    expect(run.stderr).toBe("");
    const document: AggregatedImportGraph = JSON.parse(run.stdout);
    const documentGraph = document.graphs[0]!;
    for (const id of ["packages/app", "packages/lib"]) {
      const node = documentGraph.nodes.find((candidate) => candidate.id === id);
      expect(node).toBeDefined();
      const result = queryOf(cwd, id, "--level", "packages", ...workspaceConfigs);
      expect(packageGraph(result).node).toEqual(node!);
    }
  });
});

describe("c4yourself query arguments", () => {
  test("treats files as the default level", () => {
    const implicit = runQuery(fixture("folder-tree"), "src/a/deep/x.ts", "tsconfig.json");
    const explicit = runQuery(
      fixture("folder-tree"),
      "src/a/deep/x.ts",
      "--level",
      "files",
      "tsconfig.json",
    );
    expect(implicit.exitCode).toBe(0);
    expect(explicit.exitCode).toBe(0);
    expect(implicit.stdout).toBe(explicit.stdout);
  });

  test("strips one leading ./ from the node id", () => {
    const withDot = runQuery(fixture("folder-tree"), "./src/a/deep/x.ts", "tsconfig.json");
    const withoutDot = runQuery(fixture("folder-tree"), "src/a/deep/x.ts", "tsconfig.json");
    expect(withDot.exitCode).toBe(0);
    expect(withDot.stdout).toBe(withoutDot.stdout);
    expect(fileGraph(JSON.parse(withDot.stdout)).node.id).toBe("src/a/deep/x.ts");
  });

  test("fails on a bad node, a missing argument or a bad level", () => {
    const cwd = fixture("folder-tree");
    const cases: Array<Array<string>> = [
      ["src/nope.ts", "tsconfig.json"],
      [],
      ["src/a/deep/x.ts"],
      ["src/a/deep/x.ts", "--level", "bogus", "tsconfig.json"],
    ];
    for (const args of cases) {
      const result = runQuery(cwd, ...args);
      expect(result.exitCode).toBe(1);
      expect(result.stdout).toBe("");
      expect(result.stderr).not.toBe("");
    }
  });

  test("prints help without a node or tsconfig", () => {
    const result = runQuery(fixture("folder-tree"), "--help");
    expect(result.exitCode).toBe(0);
    expect(result.stdout).not.toBe("");
  });

  test("prints byte-identical output for two runs at each level", () => {
    const cwd = fixture("folder-tree");
    const cases: Array<Array<string>> = [
      ["src/a/deep/x.ts", "tsconfig.json"],
      [".", "--level", "packages", "tsconfig.json"],
      ["src", "--level", "folders", "tsconfig.json"],
    ];
    for (const args of cases) {
      const first = runQuery(cwd, ...args);
      const second = runQuery(cwd, ...args);
      expect(first.exitCode).toBe(0);
      expect(second.exitCode).toBe(0);
      expect(second.stdout).toBe(first.stdout);
    }
  });
});

describe("queryNeighbours package entry", () => {
  test("matches the CLI's JSON output", () => {
    const cwd = fixture("folder-tree");
    const value = queryNeighbours({
      tsconfigs: ["tsconfig.json"],
      conditionSets: [null],
      node: "src",
      level: "folders",
      cwd,
    });
    const result = runQuery(cwd, "src", "--level", "folders", "tsconfig.json");
    expect(result.exitCode).toBe(0);
    expect(value).toEqual(JSON.parse(result.stdout));
  });
});
