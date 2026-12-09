import { posix, resolve } from "node:path";
import ts from "typescript";

import {
  compareRecordStrings,
  createOutputPathMapper,
  createProgram,
  type ImportGraph,
  type LoadedConfig,
  loadConfig,
  scannedFiles,
} from "./build.ts";
import {
  type CallContext,
  type CallRecords,
  emptyCallRecords,
  scanCalls,
  sortedCalls,
  type FunctionCallEdge,
  type FunctionCallExternal,
  type FunctionCallGap,
  type SourceProgram,
} from "./calls.ts";
import {
  functionNodesOf,
  type FunctionNode,
  type FunctionNodes,
  type FunctionTreeNode,
} from "./function-nodes.ts";
import {
  emptyReferenceRecords,
  type FunctionReference,
  type ReferenceRecords,
  scanReferences,
  sortedReferences,
} from "./references.ts";
import { type OutputMapping, outputMappingOf } from "./resolve.ts";

export type { FunctionKind, FunctionNode, FunctionTreeNode, ModuleNode } from "./function-nodes.ts";

export type FunctionConditionGraph = {
  conditions: Array<string> | null;
  complete: boolean;
  nodes: Array<FunctionTreeNode>;
  edges: Array<FunctionCallEdge>;
  gaps: Array<FunctionCallGap>;
  externals: Array<FunctionCallExternal>;
  references: Array<FunctionReference>;
};
export type FunctionImportGraph = {
  formatVersion: 2;
  level: "functions";
  tsconfigs: Array<string>;
  graphs: Array<FunctionConditionGraph>;
};

type ProgramFunctions = {
  program: ts.Program;
  nodesFor: (sourceFile: ts.SourceFile) => FunctionNodes;
};

type ContextOptions = {
  rootIds: Set<string>;
  functionIds: Set<string>;
  mappings: Array<OutputMapping>;
  toOutputPath: (file: string) => string;
  sourceProgram: (file: string) => SourceProgram | undefined;
};

type CallScanOptions = ContextOptions & { records: CallRecords };

type ConditionSource = {
  configs: Array<LoadedConfig>;
  toOutputPath: (file: string) => string;
};

function rootModuleIds(graph: ImportGraph): Set<string> {
  const ids = new Set<string>();
  for (const conditionGraph of graph.graphs) {
    for (const id of conditionGraph.nodes) {
      ids.add(id);
    }
  }
  return ids;
}

function functionNodeCache(
  toOutputPath: (file: string) => string,
): (sourceFile: ts.SourceFile) => FunctionNodes {
  const cache = new Map<string, FunctionNodes>();
  return (sourceFile) => {
    const cached = cache.get(sourceFile.fileName);
    if (cached !== undefined) {
      return cached;
    }
    const entry = functionNodesOf(sourceFile, toOutputPath(sourceFile.fileName));
    cache.set(sourceFile.fileName, entry);
    return entry;
  };
}

function programFunctions(
  program: ts.Program,
  toOutputPath: (file: string) => string,
): ProgramFunctions {
  return { program, nodesFor: functionNodeCache(toOutputPath) };
}

/** Resolves a source file to the first program of a condition set that includes it. */
function sourcePrograms(
  runs: Array<ProgramFunctions>,
): (file: string) => SourceProgram | undefined {
  const cache = new Map<string, SourceProgram | undefined>();
  function resolve(file: string): SourceProgram | undefined {
    if (cache.has(file)) {
      return cache.get(file);
    }
    let found: SourceProgram | undefined;
    for (const run of runs) {
      const sourceFile = run.program.getSourceFile(file);
      if (sourceFile === undefined) {
        continue;
      }
      found = {
        checker: run.program.getTypeChecker(),
        file: sourceFile,
        idOf: (declaration) => run.nodesFor(declaration.getSourceFile()).ids.get(declaration),
      };
      break;
    }
    cache.set(file, found);
    return found;
  }
  return resolve;
}

function programsForCondition(
  source: ConditionSource,
  conditions: Array<string> | null,
  defaults: Array<ProgramFunctions>,
): Array<ProgramFunctions> {
  if (conditions === null) {
    return defaults;
  }
  return source.configs.map((config) =>
    programFunctions(createProgram(config, conditions), source.toOutputPath),
  );
}

function callContext(run: ProgramFunctions, options: ContextOptions): CallContext {
  return {
    checker: run.program.getTypeChecker(),
    rootIds: options.rootIds,
    functionIds: options.functionIds,
    mappings: options.mappings,
    toOutputPath: options.toOutputPath,
    idsFor: (sourceFile) => run.nodesFor(sourceFile).ids,
    isDefaultLibrary: (sourceFile) => run.program.isSourceFileDefaultLibrary(sourceFile),
    sourceProgram: options.sourceProgram,
  };
}

function scanProgramCalls(run: ProgramFunctions, options: CallScanOptions): void {
  const context = callContext(run, options);
  for (const sourceFile of scannedFiles(run.program)) {
    const moduleId = options.toOutputPath(sourceFile.fileName);
    if (!options.rootIds.has(moduleId)) {
      continue;
    }
    scanCalls(sourceFile, context, options.records);
  }
}

function referenceRecordsOf(
  runs: Array<ProgramFunctions>,
  options: ContextOptions,
): ReferenceRecords {
  const records = emptyReferenceRecords();
  for (const run of runs) {
    const context = callContext(run, options);
    for (const sourceFile of scannedFiles(run.program)) {
      const moduleId = options.toOutputPath(sourceFile.fileName);
      if (!options.rootIds.has(moduleId)) {
        continue;
      }
      scanReferences(sourceFile, context, records);
    }
  }
  return records;
}

/** Lists the named functions and methods of every module, under the file graph's condition sets. */
export function buildFunctionGraph(graph: ImportGraph, cwd: string): FunctionImportGraph {
  const rootIds = rootModuleIds(graph);
  const toOutputPath = createOutputPathMapper(cwd);
  const configs = graph.tsconfigs.map((tsconfig) => loadConfig(resolve(cwd, tsconfig)));
  const mappings = configs.flatMap(
    (config) => outputMappingOf(config.path, config.parsed.options) ?? [],
  );
  const source: ConditionSource = { configs, toOutputPath };
  const defaults: Array<ProgramFunctions> = [];
  const functions = new Map<string, FunctionNode>();
  for (const config of configs) {
    const created = programFunctions(createProgram(config, null), toOutputPath);
    defaults.push(created);
    for (const sourceFile of scannedFiles(created.program)) {
      const moduleId = toOutputPath(sourceFile.fileName);
      if (!rootIds.has(moduleId)) {
        continue;
      }
      for (const node of created.nodesFor(sourceFile).nodes) {
        functions.set(node.id, node);
      }
    }
  }
  const functionIds = new Set(functions.keys());
  const references = sortedReferences(
    referenceRecordsOf(defaults, {
      rootIds,
      functionIds,
      mappings,
      toOutputPath,
      sourceProgram: sourcePrograms(defaults),
    }),
  );
  const nodes: Array<FunctionTreeNode> = [];
  for (const id of rootIds) {
    nodes.push({ id, name: posix.basename(id), parent: null, kind: "module" });
  }
  nodes.push(...functions.values());
  nodes.sort((left, right) => compareRecordStrings(left.id, right.id));
  return {
    formatVersion: 2,
    level: "functions",
    tsconfigs: graph.tsconfigs,
    graphs: graph.graphs.map((conditionGraph) => {
      const programs = programsForCondition(source, conditionGraph.conditions, defaults);
      const sourceProgram = sourcePrograms(programs);
      const records = emptyCallRecords();
      for (const created of programs) {
        scanProgramCalls(created, {
          rootIds,
          functionIds,
          mappings,
          toOutputPath,
          sourceProgram,
          records,
        });
      }
      const calls = sortedCalls(records);
      return {
        conditions: conditionGraph.conditions,
        complete: conditionGraph.complete,
        nodes,
        edges: calls.edges,
        gaps: calls.gaps,
        externals: calls.externals,
        references,
      };
    }),
  };
}
