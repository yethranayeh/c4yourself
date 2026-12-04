import ts from "typescript";

export type EdgeKind = "runtime" | "erased" | "dynamic";

export type LiteralImportSite = {
  line: number;
  kind: EdgeKind;
  specifier: ts.StringLiteralLike;
};

export type ComputedImportSite = {
  line: number;
  kind: EdgeKind;
  expression: string;
};

export type ImportSites = {
  literal: Array<LiteralImportSite>;
  computed: Array<ComputedImportSite>;
};

function lineOf(node: ts.Node, sourceFile: ts.SourceFile): number {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
}

// Without verbatimModuleSyntax, TypeScript drops an import or re-export whose every named element is marked `type`
function allElementsTypeOnly(elements: ts.NodeArray<ts.ImportSpecifier | ts.ExportSpecifier>) {
  return elements.length > 0 && elements.every((element) => element.isTypeOnly);
}

function importDeclarationKind(node: ts.ImportDeclaration, verbatim: boolean): EdgeKind {
  const clause = node.importClause;
  if (clause === undefined) {
    return "runtime";
  }
  if (clause.phaseModifier === ts.SyntaxKind.TypeKeyword) {
    return "erased";
  }
  const namedBindings = clause.namedBindings;
  const onlyTypeSpecifiers =
    !verbatim &&
    clause.name === undefined &&
    namedBindings !== undefined &&
    ts.isNamedImports(namedBindings) &&
    allElementsTypeOnly(namedBindings.elements);
  return onlyTypeSpecifiers ? "erased" : "runtime";
}

function exportDeclarationKind(node: ts.ExportDeclaration, verbatim: boolean): EdgeKind {
  if (node.isTypeOnly) {
    return "erased";
  }
  const clause = node.exportClause;
  const onlyTypeSpecifiers =
    !verbatim &&
    clause !== undefined &&
    ts.isNamedExports(clause) &&
    allElementsTypeOnly(clause.elements);
  return onlyTypeSpecifiers ? "erased" : "runtime";
}

function callKind(node: ts.CallExpression): EdgeKind | undefined {
  if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
    return "dynamic";
  }
  if (ts.isIdentifier(node.expression) && node.expression.text === "require") {
    return "runtime";
  }
  return undefined;
}

// Module augmentations (`declare module "./x"` inside a module) only add types
function isModuleAugmentation(node: ts.ModuleDeclaration, sourceFile: ts.SourceFile): boolean {
  return ts.isStringLiteral(node.name) && ts.isExternalModule(sourceFile);
}

function specifierOf(node: ts.Node, sourceFile: ts.SourceFile): ts.Expression | undefined {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
    return node.moduleSpecifier;
  }
  if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
    return node.moduleReference.expression;
  }
  if (ts.isCallExpression(node)) {
    return node.arguments[0];
  }
  if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
    return node.argument.literal as ts.Expression;
  }
  if (ts.isModuleDeclaration(node) && isModuleAugmentation(node, sourceFile)) {
    return node.name as ts.StringLiteral;
  }
  return undefined;
}

type KindContext = { sourceFile: ts.SourceFile; verbatim: boolean };

function kindOf(node: ts.Node, context: KindContext): EdgeKind | undefined {
  if (ts.isImportDeclaration(node)) {
    return importDeclarationKind(node, context.verbatim);
  }
  if (ts.isExportDeclaration(node)) {
    return node.moduleSpecifier === undefined
      ? undefined
      : exportDeclarationKind(node, context.verbatim);
  }
  if (ts.isImportEqualsDeclaration(node)) {
    return node.isTypeOnly ? "erased" : "runtime";
  }
  if (ts.isCallExpression(node)) {
    return callKind(node);
  }
  if (ts.isImportTypeNode(node)) {
    return "erased";
  }
  if (ts.isModuleDeclaration(node) && isModuleAugmentation(node, context.sourceFile)) {
    return "erased";
  }
  return undefined;
}

function addSite(sites: ImportSites, node: ts.Node, context: KindContext) {
  const kind = kindOf(node, context);
  if (kind === undefined) {
    return;
  }
  const specifier = specifierOf(node, context.sourceFile);
  const line = lineOf(specifier ?? node, context.sourceFile);
  if (specifier !== undefined && ts.isStringLiteralLike(specifier)) {
    sites.literal.push({ line, kind, specifier });
    return;
  }
  const expression = specifier === undefined ? "" : specifier.getText(context.sourceFile);
  sites.computed.push({ line, kind, expression });
}

/** Lists every place a file refers to another module, without running or type-checking it. */
export function collectImportSites(sourceFile: ts.SourceFile, verbatim: boolean): ImportSites {
  const sites: ImportSites = { literal: [], computed: [] };
  const context = { sourceFile, verbatim };
  const visit = (node: ts.Node) => {
    addSite(sites, node, context);
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return sites;
}
