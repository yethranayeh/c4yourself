import {
  compareRecordStrings,
  GraphInputError,
  type ConditionGraph,
  type GraphExternal,
  type GraphGap,
  type ImportGraph,
} from "./build.ts";

import { existsSync, readFileSync } from "node:fs";
import { isAbsolute, join, posix, relative, resolve, sep } from "node:path";

export type AggregateKinds = { runtime: number; erased: number; dynamic: number };
export type AggregateGapCounts = {
  unresolved: number;
  computed: number;
  "declaration-without-source": number;
};
export type AggregateNode = {
  id: string;
  name: string;
  fileCount: number;
  gaps: AggregateGapCounts;
  internal: AggregateKinds;
  cyclic: boolean;
};
export type AggregateEdge = { from: string; to: string; kinds: AggregateKinds };
export type AggregateExternal = { from: string; module: string; kinds: AggregateKinds };
export type AggregatedConditionGraph = {
  conditions: Array<string> | null;
  complete: boolean;
  nodes: Array<AggregateNode>;
  edges: Array<AggregateEdge>;
  externals: Array<AggregateExternal>;
};
export type AggregatedImportGraph = {
  formatVersion: 2;
  level: "packages";
  tsconfigs: Array<string>;
  graphs: Array<AggregatedConditionGraph>;
};
export type PackageEntry = { id: string; name: string };
export type PackageIndex = { cwd: string; packagesByDirectory: Map<string, PackageEntry> };

function toPosix(path: string): string {
  return path.split(sep).join("/");
}

function relativeToCwd(cwd: string, file: string): string {
  const path = toPosix(relative(cwd, resolve(cwd, file)));
  return path === "" ? "." : path;
}

function isOutsideCwd(path: string): boolean {
  return path === ".." || path.startsWith("../") || isAbsolute(path);
}

function packageName(parsed: unknown): string | undefined {
  if (typeof parsed !== "object" || parsed === null) {
    return undefined;
  }
  const name = (parsed as { name?: unknown }).name;
  return typeof name === "string" && name !== "" ? name : undefined;
}

// Reads the package.json in `directory`, relative to cwd, or undefined if there is none
function readPackageJson(cwd: string, directory: string): PackageEntry | undefined {
  const relativeFile = directory === "." ? "package.json" : `${directory}/package.json`;
  const file = join(cwd, relativeFile);
  if (!existsSync(file)) {
    return undefined;
  }
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    throw new GraphInputError(`cannot read ${relativeFile}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new GraphInputError(`cannot parse ${relativeFile}`);
  }
  return { id: directory, name: packageName(parsed) ?? directory };
}

// Resolves the package for `start` and every folder below it that is still unresolved
function fillDirectory(index: PackageIndex, start: string) {
  const chain: Array<string> = [];
  let directory = start;
  let entry: PackageEntry | undefined;
  while (entry === undefined) {
    entry = index.packagesByDirectory.get(directory);
    if (entry !== undefined) {
      break;
    }
    chain.push(directory);
    if (directory === ".") {
      break;
    }
    entry = readPackageJson(index.cwd, directory);
    if (entry !== undefined) {
      break;
    }
    directory = posix.dirname(directory);
  }
  const resolved = entry ?? index.packagesByDirectory.get(".")!;
  for (const chained of chain) {
    index.packagesByDirectory.set(chained, resolved);
  }
}

export function buildPackageIndex(cwd: string, files: Iterable<string>): PackageIndex {
  const packagesByDirectory = new Map<string, PackageEntry>();
  packagesByDirectory.set(".", readPackageJson(cwd, ".") ?? { id: ".", name: "." });
  const index: PackageIndex = { cwd, packagesByDirectory };
  for (const file of files) {
    const path = relativeToCwd(cwd, file);
    if (isOutsideCwd(path)) {
      continue;
    }
    fillDirectory(index, posix.dirname(path));
  }
  return index;
}

export function packageOf(index: PackageIndex, file: string): PackageEntry {
  const cwdEntry = index.packagesByDirectory.get(".")!;
  const path = relativeToCwd(index.cwd, file);
  if (isOutsideCwd(path)) {
    return cwdEntry;
  }
  return index.packagesByDirectory.get(posix.dirname(path)) ?? cwdEntry;
}

export type FolderPlacement = { package: PackageEntry; folder: string };

export function placeInPackage(index: PackageIndex, file: string): FolderPlacement {
  const packageEntry = packageOf(index, file);
  const path = relativeToCwd(index.cwd, file);
  // Outside the cwd there is no folder tree, so the package id is the folder
  const folder = isOutsideCwd(path) ? packageEntry.id : posix.dirname(path);
  return { package: packageEntry, folder };
}

export function zeroKinds(): AggregateKinds {
  return { runtime: 0, erased: 0, dynamic: 0 };
}

export function zeroGaps(): AggregateGapCounts {
  return { unresolved: 0, computed: 0, "declaration-without-source": 0 };
}

function nodeFor(nodes: Map<string, AggregateNode>, entry: PackageEntry): AggregateNode {
  let node = nodes.get(entry.id);
  if (node === undefined) {
    node = {
      id: entry.id,
      name: entry.name,
      fileCount: 0,
      gaps: zeroGaps(),
      internal: zeroKinds(),
      cyclic: false,
    };
    nodes.set(entry.id, node);
  }
  return node;
}

type CycleFrame = { node: string; next: number };

function hasCycle(files: Array<string>, adjacency: Map<string, Array<string>>): boolean {
  const state = new Map<string, "visiting" | "done">();
  for (const start of files) {
    if (state.get(start) !== undefined) {
      continue;
    }
    state.set(start, "visiting");
    const stack: Array<CycleFrame> = [{ node: start, next: 0 }];
    while (stack.length > 0) {
      const frame = stack.at(-1)!;
      const targets = adjacency.get(frame.node) ?? [];
      const target = targets[frame.next];
      if (target === undefined) {
        state.set(frame.node, "done");
        stack.pop();
        continue;
      }
      frame.next += 1;
      const targetState = state.get(target);
      if (targetState === "visiting") {
        return true;
      }
      if (targetState === "done") {
        continue;
      }
      state.set(target, "visiting");
      stack.push({ node: target, next: 0 });
    }
  }
  return false;
}

export function compareEdges(left: AggregateEdge, right: AggregateEdge): number {
  const byFrom = compareRecordStrings(left.from, right.from);
  return byFrom === 0 ? compareRecordStrings(left.to, right.to) : byFrom;
}

export function compareExternals(left: AggregateExternal, right: AggregateExternal): number {
  const byFrom = compareRecordStrings(left.from, right.from);
  return byFrom === 0 ? compareRecordStrings(left.module, right.module) : byFrom;
}

type EdgeInput = { from: PackageEntry; to: PackageEntry; kind: keyof AggregateKinds };

function addEdge(edges: Map<string, AggregateEdge>, input: EdgeInput) {
  const key = `${input.from.id}\u0000${input.to.id}`;
  let edge = edges.get(key);
  if (edge === undefined) {
    edge = { from: input.from.id, to: input.to.id, kinds: zeroKinds() };
    edges.set(key, edge);
  }
  edge.kinds[input.kind] += 1;
}

type ExternalInput = { from: PackageEntry; module: string; kind: keyof AggregateKinds };

function addExternal(externals: Map<string, AggregateExternal>, input: ExternalInput) {
  const key = `${input.from.id}\u0000${input.module}`;
  let external = externals.get(key);
  if (external === undefined) {
    external = { from: input.from.id, module: input.module, kinds: zeroKinds() };
    externals.set(key, external);
  }
  external.kinds[input.kind] += 1;
}

function addAdjacency(adjacency: Map<string, Array<string>>, from: string, to: string) {
  const targets = adjacency.get(from) ?? [];
  targets.push(to);
  adjacency.set(from, targets);
}

export function aggregateConditionGraph(
  graph: ConditionGraph,
  index: PackageIndex,
): AggregatedConditionGraph {
  const nodes = new Map<string, AggregateNode>();
  const filesByPackage = new Map<string, Array<string>>();
  const edges = new Map<string, AggregateEdge>();
  const externals = new Map<string, AggregateExternal>();
  const internalEdges = new Map<string, Map<string, Array<string>>>();

  function collectFiles(files: Array<string>) {
    for (const file of files) {
      const entry = packageOf(index, file);
      nodeFor(nodes, entry).fileCount += 1;
      const packageFiles = filesByPackage.get(entry.id) ?? [];
      packageFiles.push(file);
      filesByPackage.set(entry.id, packageFiles);
    }
  }

  function collectGaps(gaps: Array<GraphGap>) {
    for (const gap of gaps) {
      nodeFor(nodes, packageOf(index, gap.from)).gaps[gap.reason] += 1;
    }
  }

  function collectExternals(records: Array<GraphExternal>) {
    for (const external of records) {
      addExternal(externals, {
        from: packageOf(index, external.from),
        module: external.module,
        kind: external.kind,
      });
    }
  }

  collectFiles(graph.nodes);

  for (const edge of graph.edges) {
    const from = packageOf(index, edge.from);
    const to = packageOf(index, edge.to);
    nodeFor(nodes, from);
    nodeFor(nodes, to);
    if (from.id !== to.id) {
      addEdge(edges, { from, to, kind: edge.kind });
      continue;
    }
    nodeFor(nodes, from).internal[edge.kind] += 1;
    if (edge.kind === "erased") {
      continue;
    }
    const adjacency = internalEdges.get(from.id) ?? new Map<string, Array<string>>();
    addAdjacency(adjacency, edge.from, edge.to);
    internalEdges.set(from.id, adjacency);
  }

  for (const [id, files] of filesByPackage) {
    const node = nodes.get(id);
    if (node !== undefined) {
      node.cyclic = hasCycle(files, internalEdges.get(id) ?? new Map());
    }
  }

  collectGaps(graph.gaps);
  collectExternals(graph.externals);

  return {
    conditions: graph.conditions,
    complete: graph.complete,
    nodes: [...nodes.values()].sort((left, right) => compareRecordStrings(left.id, right.id)),
    edges: [...edges.values()].sort(compareEdges),
    externals: [...externals.values()].sort(compareExternals),
  };
}

export function packageIndexForGraph(graph: ImportGraph, cwd: string): PackageIndex {
  const files = new Set<string>();
  for (const conditionGraph of graph.graphs) {
    for (const file of conditionGraph.nodes) {
      files.add(file);
    }
  }
  return buildPackageIndex(cwd, files);
}

export function aggregateImportGraph(graph: ImportGraph, cwd: string): AggregatedImportGraph {
  const index = packageIndexForGraph(graph, cwd);
  return {
    formatVersion: 2,
    level: "packages",
    tsconfigs: graph.tsconfigs,
    graphs: graph.graphs.map((conditionGraph) => aggregateConditionGraph(conditionGraph, index)),
  };
}
