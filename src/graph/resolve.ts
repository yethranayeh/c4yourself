import { isBuiltin } from "node:module";
import ts from "typescript";

export type Resolution =
  | { type: "module"; file: string }
  | { type: "external"; module: string }
  | { type: "gap"; reason: "unresolved" };

export function isInNodeModules(file: string): boolean {
  return file.split(/[\\/]/).includes("node_modules");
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
  return { type: "module", file };
}
