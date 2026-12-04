import type { ConditionGraph, GraphGap, ImportGraph } from "../graph/build.ts";

import { compareRecords, compareRecordStrings } from "../graph/build.ts";
import { findCycles, type ImportCycle } from "./cycles.ts";
import { ruleViolationFinder, type RuleCheck, type RuleViolation } from "./rules.ts";

export type ConditionSet = ConditionGraph["conditions"];

/** A finding with every condition set it was found in, in the order the sets were given. */
type InConditionSets<T> = T & { conditions: Array<ConditionSet> };

export type CycleFinding = InConditionSets<ImportCycle>;
export type GapFinding = InConditionSets<GraphGap>;
export type RuleViolationFinding = InConditionSets<RuleViolation>;

export type CheckFindings = {
  passed: boolean;
  runtimeCycles: Array<CycleFinding>;
  gaps: Array<GapFinding>;
  ruleViolations: Array<RuleViolationFinding>;
  dynamicCycles: Array<CycleFinding>;
};

type GraphFindings = {
  conditions: ConditionSet;
  runtime: Array<ImportCycle>;
  dynamic: Array<ImportCycle>;
  gaps: Array<GraphGap>;
  violations: Array<RuleViolation>;
};

// The same finding in several condition sets becomes one finding that names every set
function mergeAcrossSets<T>(
  perGraph: Array<GraphFindings>,
  select: (findings: GraphFindings) => Array<T>,
  compare: (left: T, right: T) => number,
): Array<InConditionSets<T>> {
  const merged = new Map<string, { item: T; conditions: Array<ConditionSet> }>();
  for (const findings of perGraph) {
    for (const item of select(findings)) {
      const key = JSON.stringify(item);
      const entry = merged.get(key) ?? { item, conditions: [] };
      entry.conditions.push(findings.conditions);
      merged.set(key, entry);
    }
  }
  return [...merged.values()]
    .sort((left, right) => compare(left.item, right.item))
    .map(({ item, conditions }) => ({ ...item, conditions }));
}

function compareCycles(left: ImportCycle, right: ImportCycle): number {
  const sharedLength = Math.min(left.steps.length, right.steps.length);
  for (let position = 0; position < sharedLength; position += 1) {
    const order = compareRecords(left.steps[position]!, right.steps[position]!);
    if (order !== 0) {
      return order;
    }
  }
  if (left.steps.length !== right.steps.length) {
    return left.steps.length - right.steps.length;
  }
  return compareRecordStrings(left.files.join("\n"), right.files.join("\n"));
}

const noRules: RuleCheck = { rules: [], folder: ".", cwd: "." };

/**
 * Checks every condition graph for runtime cycles, gaps and rule violations, which fail,
 * and dynamic cycles, which are only reported.
 */
export function checkImportGraph(graph: ImportGraph, rules: RuleCheck = noRules): CheckFindings {
  const violationsIn = ruleViolationFinder(rules);
  const perGraph = graph.graphs.map((conditionGraph) => ({
    conditions: conditionGraph.conditions,
    gaps: conditionGraph.gaps,
    violations: violationsIn(conditionGraph),
    ...findCycles(conditionGraph),
  }));
  const runtimeCycles = mergeAcrossSets(perGraph, (findings) => findings.runtime, compareCycles);
  const gaps = mergeAcrossSets(perGraph, (findings) => findings.gaps, compareRecords);
  const ruleViolations = mergeAcrossSets(
    perGraph,
    (findings) => findings.violations,
    compareRecords,
  );
  const dynamicCycles = mergeAcrossSets(perGraph, (findings) => findings.dynamic, compareCycles);
  return {
    passed: runtimeCycles.length === 0 && gaps.length === 0 && ruleViolations.length === 0,
    runtimeCycles,
    gaps,
    ruleViolations,
    dynamicCycles,
  };
}
