import { flowFunctionsFor, type FlowGapStep, walkFlow } from "./flow.ts";
import type { FunctionConditionGraph } from "./graph/functions.ts";

export type FlowCompareFirst = { caller: string; file: string; line: number };
export type FlowCompareEntry = { id: string; first: FlowCompareFirst | null };
export type FlowCompareSide = {
  entry: string;
  functions: number;
  complete: boolean;
  gaps: Array<FlowGapStep>;
};
export type FlowCompareGraph = {
  conditions: Array<string> | null;
  a: FlowCompareSide;
  b: FlowCompareSide;
  shared: number;
  onlyA: Array<FlowCompareEntry>;
  onlyB: Array<FlowCompareEntry>;
};
export type FlowCompareDocument = {
  formatVersion: 2;
  kind: "flow-compare";
  level: "functions";
  tsconfigs: Array<string>;
  graphs: Array<FlowCompareGraph>;
};
export type FlowCompareOptions = {
  a: string;
  b: string;
  tsconfigs: Array<string>;
  conditionSets: Array<Array<string> | null>;
  cwd: string;
};

type SideWalk = {
  entry: string;
  ids: Array<string>;
  firstById: Map<string, FlowCompareFirst | null>;
  gaps: Array<FlowGapStep>;
  complete: boolean;
};

function fileOf(id: string): string {
  const hash = id.indexOf("#");
  return hash === -1 ? id : id.slice(0, hash);
}

function walkSide(conditionGraph: FunctionConditionGraph, entry: string): SideWalk {
  const ids = [entry];
  const reached = new Set(ids);
  const firstById = new Map<string, FlowCompareFirst | null>([[entry, null]]);
  const gaps: Array<FlowGapStep> = [];
  for (const step of walkFlow(conditionGraph, entry)) {
    if (step.kind === "gap") {
      gaps.push(step);
      continue;
    }
    if (step.kind !== "call" || reached.has(step.to)) {
      continue;
    }
    reached.add(step.to);
    ids.push(step.to);
    firstById.set(step.to, { caller: step.from, file: fileOf(step.from), line: step.line });
  }
  return { entry, ids, firstById, gaps, complete: conditionGraph.complete };
}

function sideRecord(walk: SideWalk): FlowCompareSide {
  return {
    entry: walk.entry,
    functions: walk.ids.length,
    complete: walk.complete,
    gaps: walk.gaps,
  };
}

function difference(
  ids: Array<string>,
  firstById: Map<string, FlowCompareFirst | null>,
  otherSideIds: Set<string>,
): Array<FlowCompareEntry> {
  return ids
    .filter((id) => !otherSideIds.has(id))
    .map((id) => ({ id, first: firstById.get(id) ?? null }));
}

function compareConditionGraph(
  conditionGraph: FunctionConditionGraph,
  a: string,
  b: string,
): FlowCompareGraph {
  const sideA = walkSide(conditionGraph, a);
  const sideB = walkSide(conditionGraph, b);
  const reachedA = new Set(sideA.ids);
  const reachedB = new Set(sideB.ids);
  const shared = sideA.ids.filter((id) => reachedB.has(id)).length;
  return {
    conditions: conditionGraph.conditions,
    a: sideRecord(sideA),
    b: sideRecord(sideB),
    shared,
    onlyA: difference(sideA.ids, sideA.firstById, reachedB),
    onlyB: difference(sideB.ids, sideB.firstById, reachedA),
  };
}

/** Compares the functions two entries reach under each condition set. */
export function compareFlows(options: FlowCompareOptions): FlowCompareDocument {
  const { functions, ids } = flowFunctionsFor(options, [options.a, options.b]);
  const a = ids[0]!;
  const b = ids[1]!;
  return {
    formatVersion: 2,
    kind: "flow-compare",
    level: "functions",
    tsconfigs: functions.tsconfigs,
    graphs: functions.graphs.map((conditionGraph) => compareConditionGraph(conditionGraph, a, b)),
  };
}
