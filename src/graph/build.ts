import type { OutputMapping, ResolveContext } from "./resolve.ts";

import { readFileSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import ts from "typescript";

import { collectImportSites, type EdgeKind } from "./import-sites.ts";
import { isInNodeModules, outputMappingOf, resolveSpecifier } from "./resolve.ts";

export const graphFormatVersion = 1;

export type GraphEdge = {
  from: string;
  line: number;
  specifier: string;
  kind: EdgeKind;
  to: string;
};
export type GraphExternal = {
  from: string;
  line: number;
  specifier: string;
  kind: EdgeKind;
  module: string;
};
export type GapReason = "unresolved" | "computed" | "declaration-without-source";
export type GraphGap = {
  from: string;
  line: number;
  specifier: string;
  kind: EdgeKind;
  reason: GapReason;
};

/** One import graph for one condition set. `conditions: null` uses each tsconfig's own customConditions. */
export type ConditionGraph = {
  conditions: Array<string> | null;
  complete: boolean;
  nodes: Array<string>;
  edges: Array<GraphEdge>;
  gaps: Array<GraphGap>;
  externals: Array<GraphExternal>;
};

export type ImportGraph = {
  formatVersion: typeof graphFormatVersion;
  tsconfigs: Array<string>;
  graphs: Array<ConditionGraph>;
};

export type BuildGraphOptions = {
  tsconfigs: Array<string>;
  /** Each entry gives one graph. `null` keeps each tsconfig's own `customConditions` */
  conditionSets: Array<Array<string> | null>;
  /** Paths in the output are relative to this folder. */
  cwd: string;
};

/** Whether an input is missing or present but unusable. */
export type InputErrorCode = "not_found" | "invalid_input" | "unsupported_typescript";

/** A problem with the input, such as a tsconfig that cannot be read. */
export class GraphInputError extends Error {
  readonly code: InputErrorCode;

  constructor(message: string, code: InputErrorCode = "invalid_input") {
    super(message);
    this.code = code;
  }
}

/** A TypeScript install that does not carry the compiler API c4yourself reads. */
export class UnsupportedTypeScriptError extends GraphInputError {
  constructor(message: string) {
    super(message, "unsupported_typescript");
    this.name = "UnsupportedTypeScriptError";
  }
}

/** The parts of the TypeScript module that the compiler API check reads. */
export type TypeScriptModule = {
  version: string;
  sys?: { fileExists?: unknown };
  createProgram?: unknown;
};

/** Reads the supported TypeScript range from the package's peer dependencies. */
function supportedTypeScriptRange(): string {
  const packageJson = JSON.parse(
    readFileSync(new URL("../../package.json", import.meta.url), "utf8"),
  );
  return packageJson.peerDependencies.typescript;
}

/** Stops a run when the loaded TypeScript does not carry the compiler API c4yourself reads. */
export function assertCompilerApi(compiler: TypeScriptModule = ts): void {
  const hasCompilerApi =
    typeof compiler.sys?.fileExists === "function" && typeof compiler.createProgram === "function";
  if (hasCompilerApi) {
    return;
  }

  const range = supportedTypeScriptRange();
  // The last alternative is the newest supported range.
  const alternatives = range.split("||").map((alternative) => alternative.trim());
  const installSpec = `typescript@${alternatives[alternatives.length - 1]}`;
  throw new UnsupportedTypeScriptError(
    `TypeScript ${compiler.version} does not provide the compiler API c4yourself reads. c4yourself supports typescript ${range}. Install a supported version: npm install --save-dev "${installSpec}"`,
  );
}

export type LoadedConfig = { path: string; parsed: ts.ParsedCommandLine };

const diagnosticHost: ts.FormatDiagnosticsHost = {
  getCanonicalFileName: (fileName) => fileName,
  getCurrentDirectory: () => process.cwd(),
  getNewLine: () => "\n",
};

function failOnDiagnostics(diagnostics: ReadonlyArray<ts.Diagnostic>) {
  const errors = diagnostics.filter(
    (diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error,
  );
  if (errors.length > 0) {
    throw new GraphInputError(ts.formatDiagnostics(errors, diagnosticHost).trimEnd());
  }
}

export function loadConfig(path: string): LoadedConfig {
  const absolutePath = resolve(path);
  if (!ts.sys.fileExists(absolutePath)) {
    throw new GraphInputError(`tsconfig not found: ${path}`, "not_found");
  }
  const host: ts.ParseConfigFileHost = {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (diagnostic) => failOnDiagnostics([diagnostic]),
  };
  const parsed = ts.getParsedCommandLineOfConfigFile(absolutePath, undefined, host);
  if (parsed === undefined) {
    throw new GraphInputError(`cannot read tsconfig: ${path}`);
  }
  failOnDiagnostics(parsed.errors);
  return { path: absolutePath, parsed };
}

export function createProgram(config: LoadedConfig, conditions: Array<string> | null): ts.Program {
  const options =
    conditions === null
      ? config.parsed.options
      : { ...config.parsed.options, customConditions: conditions };

  const program = ts.createProgram({
    rootNames: config.parsed.fileNames,
    options,
    projectReferences: config.parsed.projectReferences,
    host: ts.createCompilerHost(options, true),
  });
  failOnDiagnostics(program.getOptionsDiagnostics());

  return program;
}

function ambientModuleLoader(program: ts.Program): () => Set<string> {
  let names: Set<string> | undefined;
  return () => {
    names ??= new Set(
      program
        .getTypeChecker()
        .getAmbientModules()
        .map((symbol) => symbol.getName().replace(/^"(.*)"$/, "$1")),
    );
    return names;
  };
}

type GraphRecords = {
  nodes: Set<string>;
  edges: Map<string, GraphEdge>;
  gaps: Map<string, GraphGap>;
  externals: Map<string, GraphExternal>;
};

function addRecord<T>(records: Map<string, T>, record: T) {
  records.set(JSON.stringify(record), record);
}

export function scannedFiles(program: ts.Program): Array<ts.SourceFile> {
  return program
    .getSourceFiles()
    .filter(
      (file) =>
        !file.isDeclarationFile &&
        !program.isSourceFileDefaultLibrary(file) &&
        !isInNodeModules(file.fileName),
    );
}

/** Maps an absolute file name to a path relative to `cwd`, with forward slashes. */
export function createOutputPathMapper(cwd: string): (file: string) => string {
  return (file) => relative(cwd, file).split(sep).join("/");
}

type ScanContext = ResolveContext & {
  records: GraphRecords;
  toOutputPath: (file: string) => string;
};

function scanFile(sourceFile: ts.SourceFile, context: ScanContext) {
  const from = context.toOutputPath(sourceFile.fileName);
  const verbatim = context.program.getCompilerOptions().verbatimModuleSyntax === true;
  const sites = collectImportSites(sourceFile, verbatim);
  context.records.nodes.add(from);
  for (const site of sites.computed) {
    const gap = {
      from,
      line: site.line,
      specifier: site.expression,
      kind: site.kind,
      reason: "computed" as const,
    };
    addRecord(context.records.gaps, gap);
  }
  for (const site of sites.literal) {
    const base = { from, line: site.line, specifier: site.specifier.text, kind: site.kind };
    const resolution = resolveSpecifier(sourceFile, site.specifier, context);
    if (resolution.type === "module") {
      const to = context.toOutputPath(resolution.file);
      context.records.nodes.add(to);
      addRecord(context.records.edges, { ...base, to });
    } else if (resolution.type === "external") {
      addRecord(context.records.externals, { ...base, module: resolution.module });
    } else {
      addRecord(context.records.gaps, { ...base, reason: resolution.reason });
    }
  }
}

type RecordFields = Record<string, string | number>;

export function compareRecords(left: RecordFields, right: RecordFields): number {
  for (const key of Object.keys(left)) {
    const a = left[key]!;
    const b = right[key]!;
    if (a !== b) {
      return a < b ? -1 : 1;
    }
  }
  return 0;
}

function sortedRecords<T extends RecordFields>(records: Map<string, T>): Array<T> {
  return [...records.values()].sort(compareRecords);
}

type GraphRun = {
  configs: Array<LoadedConfig>;
  mappings: Array<OutputMapping>;
  toOutputPath: (file: string) => string;
};

function buildConditionGraph(run: GraphRun, conditions: Array<string> | null): ConditionGraph {
  const records: GraphRecords = {
    nodes: new Set(),
    edges: new Map(),
    gaps: new Map(),
    externals: new Map(),
  };

  for (const config of run.configs) {
    const program = createProgram(config, conditions);
    const options = program.getCompilerOptions();
    const host = ts.createCompilerHost(options, true);
    const cache = ts.createModuleResolutionCache(
      program.getCurrentDirectory(),
      (name) => name,
      options,
    );
    const context: ScanContext = {
      program,
      host,
      cache,
      mappings: run.mappings,
      ambientModules: ambientModuleLoader(program),
      records,
      toOutputPath: run.toOutputPath,
    };
    for (const sourceFile of scannedFiles(program)) {
      scanFile(sourceFile, context);
    }
  }
  return {
    conditions,
    complete: records.gaps.size === 0,
    nodes: [...records.nodes].sort(compareRecordStrings),
    edges: sortedRecords(records.edges),
    gaps: sortedRecords(records.gaps),
    externals: sortedRecords(records.externals),
  };
}

export function compareRecordStrings(left: string, right: string): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

/** Builds the module-level import graph of the given tsconfigs, once per condition set, without running any code. */
export function buildImportGraph(options: BuildGraphOptions): ImportGraph {
  assertCompilerApi();
  const toOutputPath = createOutputPathMapper(options.cwd);
  const configs = options.tsconfigs.map(loadConfig);
  const mappings = configs.flatMap(
    (config) => outputMappingOf(config.path, config.parsed.options) ?? [],
  );
  const run = { configs, mappings, toOutputPath };
  return {
    formatVersion: graphFormatVersion,
    tsconfigs: configs.map((config) => toOutputPath(config.path)),
    graphs: options.conditionSets.map((conditions) => buildConditionGraph(run, conditions)),
  };
}
