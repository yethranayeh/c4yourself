import {
  compareRecordStrings,
  type ConditionGraph,
  type GraphEdge,
  type GraphExternal,
  type GraphGap,
  type ImportGraph,
} from "./build.ts";

import { posix } from "node:path";

import {
  compareEdges,
  compareExternals,
  type AggregateGapCounts,
  type AggregateKinds,
  type PackageEntry,
  packageIndexForGraph,
  type PackageIndex,
  placeInPackage,
  zeroGaps,
  zeroKinds,
} from "./aggregate.ts";

export type FolderNode = {
  id: string;
  name: string;
  parent: string | null;
  fileCount: number;
  gaps: AggregateGapCounts;
  internal: AggregateKinds;
};
export type FolderEdge = { from: string; to: string; kinds: AggregateKinds };
export type FolderExternal = { from: string; module: string; kinds: AggregateKinds };
export type FolderConditionGraph = {
  conditions: Array<string> | null;
  complete: boolean;
  nodes: Array<FolderNode>;
  edges: Array<FolderEdge>;
  externals: Array<FolderExternal>;
};
export type FolderImportGraph = {
  formatVersion: 2;
  level: "folders";
  tsconfigs: Array<string>;
  graphs: Array<FolderConditionGraph>;
};

// The folder followed by each ancestor up to the package root
function folderChain(folder: string, root: string): Array<string> {
  const chain = [folder];
  let current = folder;
  while (current !== root) {
    current = posix.dirname(current);
    chain.push(current);
  }
  return chain;
}

function newNode(id: string, entry: PackageEntry): FolderNode {
  if (id === entry.id) {
    return {
      id,
      name: entry.name,
      parent: null,
      fileCount: 0,
      gaps: zeroGaps(),
      internal: zeroKinds(),
    };
  }
  return {
    id,
    name: posix.basename(id),
    parent: posix.dirname(id),
    fileCount: 0,
    gaps: zeroGaps(),
    internal: zeroKinds(),
  };
}

function ensureChain(
  nodes: Map<string, FolderNode>,
  chain: Array<string>,
  entry: PackageEntry,
): Array<string> {
  for (const id of chain) {
    if (!nodes.has(id)) {
      nodes.set(id, newNode(id, entry));
    }
  }
  return chain;
}

type FolderEdgeInput = { from: string; to: string; kind: keyof AggregateKinds };

function addFolderEdge(edges: Map<string, FolderEdge>, input: FolderEdgeInput) {
  const key = `${input.from}\u0000${input.to}`;
  let edge = edges.get(key);
  if (edge === undefined) {
    edge = { from: input.from, to: input.to, kinds: zeroKinds() };
    edges.set(key, edge);
  }
  edge.kinds[input.kind] += 1;
}

type FolderExternalInput = { from: string; module: string; kind: keyof AggregateKinds };

function addFolderExternal(externals: Map<string, FolderExternal>, input: FolderExternalInput) {
  const key = `${input.from}\u0000${input.module}`;
  let external = externals.get(key);
  if (external === undefined) {
    external = { from: input.from, module: input.module, kinds: zeroKinds() };
    externals.set(key, external);
  }
  external.kinds[input.kind] += 1;
}

function countOnChain(
  nodes: Map<string, FolderNode>,
  chain: Array<string>,
  count: (node: FolderNode) => void,
) {
  for (const id of chain) {
    count(nodes.get(id)!);
  }
}

export function aggregateFolderConditionGraph(
  graph: ConditionGraph,
  index: PackageIndex,
): FolderConditionGraph {
  const nodes = new Map<string, FolderNode>();
  const edges = new Map<string, FolderEdge>();
  const externals = new Map<string, FolderExternal>();

  function chainFor(file: string): Array<string> {
    const placement = placeInPackage(index, file);
    return ensureChain(
      nodes,
      folderChain(placement.folder, placement.package.id),
      placement.package,
    );
  }

  function collectFiles(files: Array<string>) {
    for (const file of files) {
      const chain = chainFor(file);
      countOnChain(nodes, chain, (node) => {
        node.fileCount += 1;
      });
    }
  }

  function collectEdge(edge: GraphEdge) {
    const fromPlacement = placeInPackage(index, edge.from);
    const toPlacement = placeInPackage(index, edge.to);
    if (fromPlacement.package.id !== toPlacement.package.id) {
      return;
    }
    const fromChain = ensureChain(
      nodes,
      folderChain(fromPlacement.folder, fromPlacement.package.id),
      fromPlacement.package,
    );
    const toChain = ensureChain(
      nodes,
      folderChain(toPlacement.folder, fromPlacement.package.id),
      fromPlacement.package,
    );
    if (fromPlacement.folder === toPlacement.folder) {
      countOnChain(nodes, fromChain, (node) => {
        node.internal[edge.kind] += 1;
      });
      return;
    }
    const fromSet = new Set(fromChain);
    const lca = toChain.find((id) => fromSet.has(id))!;
    const toIndex = toChain.indexOf(lca);
    const fromEndpoint =
      fromPlacement.folder === lca ? lca : fromChain[fromChain.indexOf(lca) - 1]!;
    const toEndpoint = toPlacement.folder === lca ? lca : toChain[toIndex - 1]!;
    addFolderEdge(edges, { from: fromEndpoint, to: toEndpoint, kind: edge.kind });
    // L and its ancestors count the edge; the child folders do not
    for (let position = toIndex; position < toChain.length; position += 1) {
      nodes.get(toChain[position]!)!.internal[edge.kind] += 1;
    }
  }

  function collectGaps(gaps: Array<GraphGap>) {
    for (const gap of gaps) {
      const chain = chainFor(gap.from);
      countOnChain(nodes, chain, (node) => {
        node.gaps[gap.reason] += 1;
      });
    }
  }

  function collectExternals(records: Array<GraphExternal>) {
    for (const external of records) {
      const placement = placeInPackage(index, external.from);
      ensureChain(nodes, folderChain(placement.folder, placement.package.id), placement.package);
      addFolderExternal(externals, {
        from: placement.folder,
        module: external.module,
        kind: external.kind,
      });
    }
  }

  collectFiles(graph.nodes);
  for (const edge of graph.edges) {
    collectEdge(edge);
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

export function aggregateFolderGraph(graph: ImportGraph, cwd: string): FolderImportGraph {
  const index = packageIndexForGraph(graph, cwd);
  return {
    formatVersion: 2,
    level: "folders",
    tsconfigs: graph.tsconfigs,
    graphs: graph.graphs.map((conditionGraph) =>
      aggregateFolderConditionGraph(conditionGraph, index),
    ),
  };
}
