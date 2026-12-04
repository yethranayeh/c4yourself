import { existsSync } from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, join, relative, resolve, sep } from "node:path";
import ts from "typescript";

/** Where a tsconfig writes its declarations, and the folder they mirror. */
export type OutputMapping = { outputDirectory: string; rootDirectory: string };

export type Resolution =
  | { type: "module"; file: string }
  | { type: "external"; module: string }
  | { type: "gap"; reason: "unresolved" | "declaration-without-source" };

const declarationExtensions: Array<[string, Array<string>]> = [
  [".d.mts", [".mts"]],
  [".d.cts", [".cts"]],
  [".d.ts", [".ts", ".tsx"]],
];

export function isInNodeModules(file: string): boolean {
  return file.split(/[\\/]/).includes("node_modules");
}

export function outputMappingOf(
  configPath: string,
  options: ts.CompilerOptions,
): OutputMapping | undefined {
  const outputDirectory = options.declarationDir ?? options.outDir;
  if (outputDirectory === undefined) {
    return undefined;
  }
  return { outputDirectory, rootDirectory: options.rootDir ?? dirname(resolve(configPath)) };
}

function isInside(file: string, directory: string): boolean {
  const path = relative(directory, file);
  return path !== "" && !path.startsWith("..") && !path.startsWith(sep) && !/^[a-zA-Z]:/.test(path);
}

function sourceCandidates(declaration: string, mapping: OutputMapping): Array<string> {
  const path = join(mapping.rootDirectory, relative(mapping.outputDirectory, declaration));
  const match = declarationExtensions.find(([extension]) => path.endsWith(extension));
  if (match === undefined) {
    return [];
  }
  const [extension, sourceExtensions] = match;
  return sourceExtensions.map(
    (sourceExtension) => path.slice(0, -extension.length) + sourceExtension,
  );
}

/**
 * Maps a declaration file under an analyzed tsconfig's outDir back to its
 *  source file using TypeScript project-reference resolution.
 * Returns `undefined` if outside any analyzed output folder.
 */
export function sourceOfDeclaration(
  declaration: string,
  mappings: Array<OutputMapping>,
): Resolution | undefined {
  const owners = mappings.filter((mapping) => isInside(declaration, mapping.outputDirectory));
  if (owners.length === 0) {
    return undefined;
  }
  const source = owners
    .flatMap((mapping) => sourceCandidates(declaration, mapping))
    .find((file) => existsSync(file));
  if (source === undefined) {
    return { type: "gap", reason: "declaration-without-source" };
  }
  return { type: "module", file: source.split(sep).join("/") };
}

// "@scope/name/sub" -> "@scope/name", "name/sub" -> "name", built-ins and other names stay whole
export function externalModuleName(specifier: string): string {
  if (isBuiltin(specifier) || specifier.startsWith("#") || specifier.includes(":")) {
    return specifier;
  }
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : (parts[0] ?? specifier);
}

export type ResolveContext = {
  program: ts.Program;
  host: ts.ModuleResolutionHost;
  cache: ts.ModuleResolutionCache;
  mappings: Array<OutputMapping>;
  ambientModules: () => Set<string>;
};

function resolveUnresolved(specifier: string, context: ResolveContext): Resolution {
  const isBareName =
    !specifier.startsWith(".") && !specifier.startsWith("#") && !specifier.startsWith("/");
  const declaredElsewhere = isBuiltin(specifier) || context.ambientModules().has(specifier);
  if (isBareName && declaredElsewhere) {
    return { type: "external", module: externalModuleName(specifier) };
  }
  return { type: "gap", reason: "unresolved" };
}

/** Resolves one import specifier with TypeScript's module resolution and the program's options. */
export function resolveSpecifier(
  sourceFile: ts.SourceFile,
  specifier: ts.StringLiteralLike,
  context: ResolveContext,
): Resolution {
  const options = context.program.getCompilerOptions();
  const mode = ts.getModeForUsageLocation(sourceFile, specifier, options);
  const { resolvedModule } = ts.resolveModuleName(
    specifier.text,
    sourceFile.fileName,
    options,
    context.host,
    context.cache,
    undefined,
    mode,
  );
  if (resolvedModule === undefined) {
    return resolveUnresolved(specifier.text, context);
  }
  const file = resolvedModule.resolvedFileName;
  if (isInNodeModules(file)) {
    return { type: "external", module: externalModuleName(specifier.text) };
  }
  return sourceOfDeclaration(file, context.mappings) ?? { type: "module", file };
}
