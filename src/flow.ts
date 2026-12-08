import { resolve } from "node:path";

import { flowFolderGraph, selectBetweenSteps } from "./flow-folders.ts";
import { packageIndexForGraph, placeInPackage } from "./graph/aggregate.ts";
import { buildImportGraph, compareRecordStrings, type ImportGraph } from "./graph/build.ts";
import type { CallGapReason } from "./graph/calls.ts";
import {
  buildFunctionGraph,
  type FunctionConditionGraph,
  type FunctionImportGraph,
} from "./graph/functions.ts";

export type FlowCallStep = {
  kind: "call";
  depth: number;
  from: string;
  to: string;
  line: number;
  specifier: string;
  repeated?: true;
};
export type FlowExternalStep = {
  kind: "external";
  depth: number;
  from: string;
  line: number;
  specifier: string;
};
export type FlowGapStep = {
  kind: "gap";
  depth: number;
  from: string;
  line: number;
  specifier: string;
  reason: CallGapReason;
};
export type FlowStep = FlowCallStep | FlowExternalStep | FlowGapStep;
export type FlowGraph = {
  conditions: Array<string> | null;
  complete: boolean;
  entry: string;
  steps: Array<FlowStep>;
};
export type FlowFolderFirst = {
  from: string;
  to: string;
  file: string;
  line: number;
};
export type FlowFolderPair = {
  index: number;
  from: string;
  to: string;
  callSites: number;
  first: FlowFolderFirst;
};
export type FlowFolderExternal = { folder: string; callSites: number };
export type FlowFolderGap = {
  folder: string;
  from: string;
  file: string;
  line: number;
  specifier: string;
  reason: CallGapReason;
};
export type FlowFolderGraph = {
  conditions: Array<string> | null;
  complete: boolean;
  entry: string;
  pairs: Array<FlowFolderPair>;
  internalCallSites: number;
  externals: Array<FlowFolderExternal>;
  gaps: Array<FlowFolderGap>;
};
export type FlowFunctionsDocument = {
  formatVersion: 2;
  kind: "flow";
  level: "functions";
  tsconfigs: Array<string>;
  between?: { from: string; to: string };
  graphs: Array<FlowGraph>;
};
export type FlowFoldersDocument = {
  formatVersion: 2;
  kind: "flow";
  level: "folders";
  tsconfigs: Array<string>;
  graphs: Array<FlowFolderGraph>;
};
export type FlowDocument = FlowFunctionsDocument | FlowFoldersDocument;
export type FlowOptions = {
  tsconfigs: Array<string>;
  conditionSets: Array<Array<string> | null>;
  node: string;
  level: "functions" | "folders";
  between: { from: string; to: string } | null;
  cwd: string;
};

export class FlowInputError extends Error {
  readonly code = "unknown_node" as const;

  constructor(message: string) {
    super(message);
    this.name = "FlowInputError";
  }
}

// A template carries what every step has and leaves depth and from to the walk.
type CallTemplate = { kind: "call"; to: string; line: number; specifier: string };
type ExternalTemplate = { kind: "external"; to: ""; line: number; specifier: string };
type GapTemplate = {
  kind: "gap";
  to: "";
  line: number;
  specifier: string;
  reason: CallGapReason;
};
type FlowTemplate = CallTemplate | ExternalTemplate | GapTemplate;

type FlowFrame = {
  id: string;
  depth: number;
  steps: Array<FlowTemplate>;
  index: number;
};

type WalkState = {
  byFrom: Map<string, Array<FlowTemplate>>;
  visited: Set<string>;
  steps: Array<FlowStep>;
  stack: Array<FlowFrame>;
};

function stripDotSlash(node: string): string {
  return node.startsWith("./") ? node.slice(2) : node;
}

function fileOf(id: string): string {
  const hash = id.indexOf("#");
  return hash === -1 ? id : id.slice(0, hash);
}

function compareNumbers(left: number, right: number): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

function templateReason(template: FlowTemplate): string {
  if (template.kind === "gap") {
    return template.reason;
  }
  return "";
}

function compareTemplates(left: FlowTemplate, right: FlowTemplate): number {
  const byLine = compareNumbers(left.line, right.line);
  if (byLine !== 0) {
    return byLine;
  }
  const byTo = compareRecordStrings(left.to, right.to);
  if (byTo !== 0) {
    return byTo;
  }
  const bySpecifier = compareRecordStrings(left.specifier, right.specifier);
  if (bySpecifier !== 0) {
    return bySpecifier;
  }
  const byKind = compareRecordStrings(left.kind, right.kind);
  if (byKind !== 0) {
    return byKind;
  }
  return compareRecordStrings(templateReason(left), templateReason(right));
}

function addTemplate(
  byFrom: Map<string, Array<FlowTemplate>>,
  from: string,
  template: FlowTemplate,
): void {
  const templates = byFrom.get(from);
  if (templates === undefined) {
    byFrom.set(from, [template]);
    return;
  }
  templates.push(template);
}

/** Indexes the calls, externals and gaps of one graph by their caller, each list sorted. */
function templateIndex(conditionGraph: FunctionConditionGraph): Map<string, Array<FlowTemplate>> {
  const byFrom = new Map<string, Array<FlowTemplate>>();
  for (const edge of conditionGraph.edges) {
    addTemplate(byFrom, edge.from, {
      kind: "call",
      to: edge.to,
      line: edge.line,
      specifier: edge.specifier,
    });
  }
  for (const external of conditionGraph.externals) {
    addTemplate(byFrom, external.from, {
      kind: "external",
      to: "",
      line: external.line,
      specifier: external.specifier,
    });
  }
  for (const gap of conditionGraph.gaps) {
    addTemplate(byFrom, gap.from, {
      kind: "gap",
      to: "",
      line: gap.line,
      specifier: gap.specifier,
      reason: gap.reason,
    });
  }
  for (const templates of byFrom.values()) {
    templates.sort(compareTemplates);
  }
  return byFrom;
}

function stepsFor(byFrom: Map<string, Array<FlowTemplate>>, id: string): Array<FlowTemplate> {
  return byFrom.get(id) ?? [];
}

function appendCallStep(state: WalkState, frame: FlowFrame, template: CallTemplate): void {
  const depth = frame.depth + 1;
  if (state.visited.has(template.to)) {
    state.steps.push({
      kind: "call",
      depth,
      from: frame.id,
      to: template.to,
      line: template.line,
      specifier: template.specifier,
      repeated: true,
    });
    return;
  }
  state.steps.push({
    kind: "call",
    depth,
    from: frame.id,
    to: template.to,
    line: template.line,
    specifier: template.specifier,
  });
  state.visited.add(template.to);
  state.stack.push({
    id: template.to,
    depth,
    steps: stepsFor(state.byFrom, template.to),
    index: 0,
  });
}

function advanceWalk(state: WalkState): void {
  const frame = state.stack[state.stack.length - 1];
  if (frame === undefined) {
    return;
  }
  if (frame.index >= frame.steps.length) {
    state.stack.pop();
    return;
  }
  const template = frame.steps[frame.index];
  frame.index += 1;
  if (template === undefined) {
    return;
  }
  const depth = frame.depth + 1;
  if (template.kind === "call") {
    appendCallStep(state, frame, template);
    return;
  }
  if (template.kind === "external") {
    state.steps.push({
      kind: "external",
      depth,
      from: frame.id,
      line: template.line,
      specifier: template.specifier,
    });
    return;
  }
  state.steps.push({
    kind: "gap",
    depth,
    from: frame.id,
    line: template.line,
    specifier: template.specifier,
    reason: template.reason,
  });
}

/** Walks the call graph depth first from one function, marking a second reach as repeated. */
export function walkFlow(conditionGraph: FunctionConditionGraph, entry: string): Array<FlowStep> {
  const byFrom = templateIndex(conditionGraph);
  const state: WalkState = {
    byFrom,
    visited: new Set<string>([entry]),
    steps: [],
    stack: [{ id: entry, depth: 0, steps: stepsFor(byFrom, entry), index: 0 }],
  };
  while (state.stack.length > 0) {
    advanceWalk(state);
  }
  return state.steps;
}

/** True when the walk reached no gap step. */
function walkComplete(steps: Array<FlowStep>): boolean {
  return steps.every((step) => step.kind !== "gap");
}

function assertFunctionNode(functions: FunctionImportGraph, id: string): void {
  const nodes = functions.graphs[0]?.nodes ?? [];
  const node = nodes.find((candidate) => candidate.id === id);
  if (node === undefined) {
    throw new FlowInputError(`node '${id}' is not in the functions graph`);
  }
  if (node.kind === "module") {
    throw new FlowInputError(`node '${id}' is a module, not a function`);
  }
}

export type FlowGraphOptions = {
  tsconfigs: Array<string>;
  conditionSets: Array<Array<string> | null>;
  cwd: string;
};

/** Builds the functions graphs a flow walks, with each entry id checked. */
export function flowFunctionsFor(
  options: FlowGraphOptions,
  entries: Array<string>,
): { graph: ImportGraph; functions: FunctionImportGraph; ids: Array<string> } {
  const graph = buildImportGraph({
    tsconfigs: options.tsconfigs.map((tsconfig) => resolve(options.cwd, tsconfig)),
    conditionSets: options.conditionSets,
    cwd: options.cwd,
  });
  const functions = buildFunctionGraph(graph, options.cwd);
  const ids = entries.map(stripDotSlash);
  for (const id of ids) {
    assertFunctionNode(functions, id);
  }
  return { graph, functions, ids };
}

/** Builds the depth-first walk of the calls one function can make under each condition set. */
export function flowFrom(options: FlowOptions): FlowDocument {
  const { graph, functions, ids } = flowFunctionsFor(options, [options.node]);
  const id = ids[0]!;
  const index = packageIndexForGraph(graph, options.cwd);
  const folderOf = (nodeId: string): string => placeInPackage(index, fileOf(nodeId)).folder;
  if (options.level === "folders") {
    return {
      formatVersion: 2,
      kind: "flow",
      level: "folders",
      tsconfigs: graph.tsconfigs,
      graphs: functions.graphs.map((conditionGraph) =>
        flowFolderGraph({
          conditions: conditionGraph.conditions,
          entry: id,
          steps: walkFlow(conditionGraph, id),
          folderOf,
        }),
      ),
    };
  }
  const document: FlowFunctionsDocument = {
    formatVersion: 2,
    kind: "flow",
    level: "functions",
    tsconfigs: graph.tsconfigs,
    graphs: functions.graphs.map((conditionGraph) => {
      const steps = walkFlow(conditionGraph, id);
      return {
        conditions: conditionGraph.conditions,
        complete: walkComplete(steps),
        entry: id,
        steps:
          options.between === null ? steps : selectBetweenSteps(steps, folderOf, options.between),
      };
    }),
  };
  if (options.between === null) {
    return document;
  }
  return { ...document, between: options.between };
}
