import { resolve } from "node:path";

import {
  aggregateImportGraph,
  type AggregateKinds,
  type AggregateNode,
  type AggregatedConditionGraph,
  compareEdges,
  compareExternals,
} from "./graph/aggregate.ts";
import {
  buildImportGraph,
  compareRecordStrings,
  type ConditionGraph,
  type GapReason,
  type GraphEdge,
  type GraphExternal,
  type GraphGap,
  type ImportGraph,
} from "./graph/build.ts";
import type { CallGapReason } from "./graph/calls.ts";
import {
  aggregateFolderGraph,
  type FolderConditionGraph,
  type FolderNode,
} from "./graph/folders.ts";
import {
  buildFunctionGraph,
  type FunctionConditionGraph,
  type FunctionTreeNode,
} from "./graph/functions.ts";
import type { EdgeKind } from "./graph/import-sites.ts";

export type QueryLevel = "files" | "packages" | "folders" | "functions";
export type SiteEdge = { to: string; specifier: string; line: number; kind: EdgeKind };
export type SiteIncomingEdge = { from: string; specifier: string; line: number; kind: EdgeKind };
export type SiteExternal = { module: string; specifier: string; line: number; kind: EdgeKind };
export type SiteGap = { specifier: string; line: number; kind: EdgeKind; reason: GapReason };
export type NeighbourEdge = { id: string; kinds: AggregateKinds };
export type FileNeighbourGraph = {
  conditions: Array<string> | null;
  complete: boolean;
  node: { id: string };
  imports: Array<SiteEdge>;
  importedBy: Array<SiteIncomingEdge>;
  externals: Array<SiteExternal>;
  gaps: Array<SiteGap>;
};
export type PackageNeighbourGraph = {
  conditions: Array<string> | null;
  complete: boolean;
  node: AggregateNode;
  imports: Array<NeighbourEdge>;
  importedBy: Array<NeighbourEdge>;
  externals: Array<{ module: string; kinds: AggregateKinds }>;
};
export type FolderNeighbourGraph = {
  conditions: Array<string> | null;
  complete: boolean;
  node: FolderNode;
  children: Array<FolderNode>;
  imports: Array<NeighbourEdge>;
  importedBy: Array<NeighbourEdge>;
  externals: Array<{ module: string; kinds: AggregateKinds }>;
};
export type FunctionCallSite = { to: string; line: number; specifier: string };
export type FunctionCallIncoming = { from: string; line: number; specifier: string };
export type FunctionCallExternalSite = { line: number; specifier: string };
export type FunctionGapSite = { line: number; specifier: string; reason: CallGapReason };
export type FunctionReferenceSite = { to: string; file: string; line: number };
export type FunctionReferenceIncoming = { from: string; file: string; line: number };
export type FunctionNeighbourGraph = {
  conditions: Array<string> | null;
  complete: boolean;
  node: FunctionTreeNode;
  children: Array<FunctionTreeNode>;
  calls: Array<FunctionCallSite>;
  calledBy: Array<FunctionCallIncoming>;
  gaps: Array<FunctionGapSite>;
  externals: Array<FunctionCallExternalSite>;
  references: Array<FunctionReferenceSite>;
  referencedBy: Array<FunctionReferenceIncoming>;
};
export type NeighbourGraph =
  | FileNeighbourGraph
  | PackageNeighbourGraph
  | FolderNeighbourGraph
  | FunctionNeighbourGraph;
export type NeighbourQuery = {
  formatVersion: 2;
  kind: "neighbours";
  level: QueryLevel;
  tsconfigs: Array<string>;
  graphs: Array<NeighbourGraph>;
};
export type QueryOptions = {
  tsconfigs: Array<string>;
  conditionSets: Array<Array<string> | null>;
  node: string;
  level: QueryLevel;
  cwd: string;
};

export class QueryInputError extends Error {
  readonly code = "unknown_node" as const;

  constructor(message: string) {
    super(message);
    this.name = "QueryInputError";
  }
}

type DocumentEdge = { from: string; to: string; kinds: AggregateKinds };
type DocumentExternal = { from: string; module: string; kinds: AggregateKinds };
type NeighbourDocumentOptions = { id: string; level: QueryLevel; cwd: string };

function stripDotSlash(node: string): string {
  return node.startsWith("./") ? node.slice(2) : node;
}

function unknownNode(id: string, level: QueryLevel): QueryInputError {
  return new QueryInputError(`node '${id}' is not in the graph at level ${level}`);
}

function findById<T extends { id: string }>(nodes: Array<T>, id: string): T | undefined {
  return nodes.find((node) => node.id === id);
}

function compareNumbers(left: number, right: number): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

function compareSiteImports(left: SiteEdge, right: SiteEdge): number {
  const byTo = compareRecordStrings(left.to, right.to);
  if (byTo !== 0) {
    return byTo;
  }
  const byLine = compareNumbers(left.line, right.line);
  if (byLine !== 0) {
    return byLine;
  }
  const bySpecifier = compareRecordStrings(left.specifier, right.specifier);
  return bySpecifier === 0 ? compareRecordStrings(left.kind, right.kind) : bySpecifier;
}

function compareSiteIncoming(left: SiteIncomingEdge, right: SiteIncomingEdge): number {
  const byFrom = compareRecordStrings(left.from, right.from);
  if (byFrom !== 0) {
    return byFrom;
  }
  const byLine = compareNumbers(left.line, right.line);
  if (byLine !== 0) {
    return byLine;
  }
  const bySpecifier = compareRecordStrings(left.specifier, right.specifier);
  return bySpecifier === 0 ? compareRecordStrings(left.kind, right.kind) : bySpecifier;
}

function compareSiteExternals(left: SiteExternal, right: SiteExternal): number {
  const byModule = compareRecordStrings(left.module, right.module);
  if (byModule !== 0) {
    return byModule;
  }
  const byLine = compareNumbers(left.line, right.line);
  if (byLine !== 0) {
    return byLine;
  }
  const bySpecifier = compareRecordStrings(left.specifier, right.specifier);
  return bySpecifier === 0 ? compareRecordStrings(left.kind, right.kind) : bySpecifier;
}

function compareSiteGaps(left: SiteGap, right: SiteGap): number {
  const bySpecifier = compareRecordStrings(left.specifier, right.specifier);
  if (bySpecifier !== 0) {
    return bySpecifier;
  }
  const byLine = compareNumbers(left.line, right.line);
  if (byLine !== 0) {
    return byLine;
  }
  const byKind = compareRecordStrings(left.kind, right.kind);
  return byKind === 0 ? compareRecordStrings(left.reason, right.reason) : byKind;
}

function fileImports(edges: Array<GraphEdge>, id: string): Array<SiteEdge> {
  return edges
    .filter((edge) => edge.from === id)
    .map((edge) => ({ to: edge.to, specifier: edge.specifier, line: edge.line, kind: edge.kind }))
    .sort(compareSiteImports);
}

function fileImportedBy(edges: Array<GraphEdge>, id: string): Array<SiteIncomingEdge> {
  return edges
    .filter((edge) => edge.to === id)
    .map((edge) => ({
      from: edge.from,
      specifier: edge.specifier,
      line: edge.line,
      kind: edge.kind,
    }))
    .sort(compareSiteIncoming);
}

function fileExternals(externals: Array<GraphExternal>, id: string): Array<SiteExternal> {
  return externals
    .filter((external) => external.from === id)
    .map((external) => ({
      module: external.module,
      specifier: external.specifier,
      line: external.line,
      kind: external.kind,
    }))
    .sort(compareSiteExternals);
}

function fileGaps(gaps: Array<GraphGap>, id: string): Array<SiteGap> {
  return gaps
    .filter((gap) => gap.from === id)
    .map((gap) => ({
      specifier: gap.specifier,
      line: gap.line,
      kind: gap.kind,
      reason: gap.reason,
    }))
    .sort(compareSiteGaps);
}

function fileNeighbourGraph(graph: ConditionGraph, id: string): FileNeighbourGraph {
  if (!graph.nodes.includes(id)) {
    throw unknownNode(id, "files");
  }
  return {
    conditions: graph.conditions,
    complete: graph.complete,
    node: { id },
    imports: fileImports(graph.edges, id),
    importedBy: fileImportedBy(graph.edges, id),
    externals: fileExternals(graph.externals, id),
    gaps: fileGaps(graph.gaps, id),
  };
}

function neighbourImports(edges: Array<DocumentEdge>, id: string): Array<NeighbourEdge> {
  return edges
    .filter((edge) => edge.from === id)
    .sort(compareEdges)
    .map((edge) => ({ id: edge.to, kinds: edge.kinds }));
}

function neighbourImportedBy(edges: Array<DocumentEdge>, id: string): Array<NeighbourEdge> {
  return edges
    .filter((edge) => edge.to === id)
    .sort(compareEdges)
    .map((edge) => ({ id: edge.from, kinds: edge.kinds }));
}

function neighbourExternals(
  externals: Array<DocumentExternal>,
  id: string,
): Array<{ module: string; kinds: AggregateKinds }> {
  return externals
    .filter((external) => external.from === id)
    .sort(compareExternals)
    .map((external) => ({ module: external.module, kinds: external.kinds }));
}

function packageNeighbourGraph(graph: AggregatedConditionGraph, id: string): PackageNeighbourGraph {
  const node = findById(graph.nodes, id);
  if (node === undefined) {
    throw unknownNode(id, "packages");
  }
  return {
    conditions: graph.conditions,
    complete: graph.complete,
    node,
    imports: neighbourImports(graph.edges, id),
    importedBy: neighbourImportedBy(graph.edges, id),
    externals: neighbourExternals(graph.externals, id),
  };
}

function folderNeighbourGraph(graph: FolderConditionGraph, id: string): FolderNeighbourGraph {
  const node = findById(graph.nodes, id);
  if (node === undefined) {
    throw unknownNode(id, "folders");
  }
  return {
    conditions: graph.conditions,
    complete: graph.complete,
    node,
    children: graph.nodes
      .filter((candidate) => candidate.parent === id)
      .sort((left, right) => compareRecordStrings(left.id, right.id)),
    imports: neighbourImports(graph.edges, id),
    importedBy: neighbourImportedBy(graph.edges, id),
    externals: neighbourExternals(graph.externals, id),
  };
}

function functionCallSites(graph: FunctionConditionGraph, id: string): Array<FunctionCallSite> {
  return graph.edges
    .filter((edge) => edge.from === id)
    .map((edge) => ({ to: edge.to, line: edge.line, specifier: edge.specifier }));
}

function functionCallIncoming(
  graph: FunctionConditionGraph,
  id: string,
): Array<FunctionCallIncoming> {
  return graph.edges
    .filter((edge) => edge.to === id)
    .map((edge) => ({ from: edge.from, line: edge.line, specifier: edge.specifier }));
}

function functionGapSites(graph: FunctionConditionGraph, id: string): Array<FunctionGapSite> {
  return graph.gaps
    .filter((gap) => gap.from === id)
    .map((gap) => ({ line: gap.line, specifier: gap.specifier, reason: gap.reason }));
}

function functionExternalSites(
  graph: FunctionConditionGraph,
  id: string,
): Array<FunctionCallExternalSite> {
  return graph.externals
    .filter((external) => external.from === id)
    .map((external) => ({ line: external.line, specifier: external.specifier }));
}

function functionReferenceSites(
  graph: FunctionConditionGraph,
  id: string,
): Array<FunctionReferenceSite> {
  return graph.references
    .filter((reference) => reference.from === id)
    .map((reference) => ({ to: reference.to, file: reference.file, line: reference.line }));
}

function functionReferenceIncoming(
  graph: FunctionConditionGraph,
  id: string,
): Array<FunctionReferenceIncoming> {
  return graph.references
    .filter((reference) => reference.to === id)
    .map((reference) => ({ from: reference.from, file: reference.file, line: reference.line }));
}

function functionNeighbourGraph(graph: FunctionConditionGraph, id: string): FunctionNeighbourGraph {
  const node = findById(graph.nodes, id);
  if (node === undefined) {
    throw unknownNode(id, "functions");
  }
  return {
    conditions: graph.conditions,
    complete: graph.complete,
    node,
    children: graph.nodes
      .filter((candidate) => candidate.parent === id)
      .sort((left, right) => compareRecordStrings(left.id, right.id)),
    calls: functionCallSites(graph, id),
    calledBy: functionCallIncoming(graph, id),
    gaps: functionGapSites(graph, id),
    externals: functionExternalSites(graph, id),
    references: functionReferenceSites(graph, id),
    referencedBy: functionReferenceIncoming(graph, id),
  };
}

function neighbourGraphs(
  graph: ImportGraph,
  options: NeighbourDocumentOptions,
): Array<NeighbourGraph> {
  if (options.level === "files") {
    return graph.graphs.map((conditionGraph) => fileNeighbourGraph(conditionGraph, options.id));
  }
  if (options.level === "packages") {
    return aggregateImportGraph(graph, options.cwd).graphs.map((conditionGraph) =>
      packageNeighbourGraph(conditionGraph, options.id),
    );
  }
  if (options.level === "functions") {
    return buildFunctionGraph(graph, options.cwd).graphs.map((conditionGraph) =>
      functionNeighbourGraph(conditionGraph, options.id),
    );
  }
  return aggregateFolderGraph(graph, options.cwd).graphs.map((conditionGraph) =>
    folderNeighbourGraph(conditionGraph, options.id),
  );
}

/** Prints one node's neighbours from the import graph at the requested level. */
export function queryNeighbours(options: QueryOptions): NeighbourQuery {
  const graph = buildImportGraph({
    tsconfigs: options.tsconfigs.map((tsconfig) => resolve(options.cwd, tsconfig)),
    conditionSets: options.conditionSets,
    cwd: options.cwd,
  });
  const id = stripDotSlash(options.node);
  return {
    formatVersion: 2,
    kind: "neighbours",
    level: options.level,
    tsconfigs: graph.tsconfigs,
    graphs: neighbourGraphs(graph, { id, level: options.level, cwd: options.cwd }),
  };
}
