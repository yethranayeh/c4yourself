import type { GraphEdge, GraphGap } from "../graph/build.ts";
import type {
  CheckFindings,
  ConditionSet,
  CycleFinding,
  RuleViolationFinding,
} from "./findings.ts";

// The default set keeps each tsconfig's own conditions, an explicit set joins its names with "+"
function conditionsLabel(conditions: Array<ConditionSet>): string {
  const names = conditions.map((set) => (set === null ? "default" : set.join("+")));
  return `[conditions: ${names.join(", ")}]`;
}

function stepLine(edge: GraphEdge): string {
  return `  ${edge.from}:${edge.line} ${JSON.stringify(edge.specifier)} ${edge.kind} -> ${edge.to}`;
}

function cycleBlock(title: string, cycle: CycleFinding): string {
  const lines = [`${title} ${conditionsLabel(cycle.conditions)}`, ...cycle.steps.map(stepLine)];
  if (cycle.files.length > cycle.steps.length) {
    lines.push(`  One cycle among ${cycle.files.length} files that import each other.`);
  }
  return lines.join("\n");
}

// A computed specifier is an expression, not a string, so it is printed as written
function gapBlock(gap: GraphGap & { conditions: Array<ConditionSet> }): string {
  const specifier = gap.reason === "computed" ? gap.specifier : JSON.stringify(gap.specifier);
  const step = `  ${gap.from}:${gap.line} ${specifier} ${gap.kind}: ${gap.reason}`;
  return `FAIL gap ${conditionsLabel(gap.conditions)}\n${step}`;
}

// Violations of one rule in the same condition sets share a block, in the order they are sorted
function ruleBlocks(violations: Array<RuleViolationFinding>): Array<string> {
  const blocks = new Map<string, Array<string>>();
  for (const violation of violations) {
    const title = `FAIL rule ${JSON.stringify(violation.rule)} ${conditionsLabel(violation.conditions)}`;
    const lines = blocks.get(title) ?? [title];
    lines.push(stepLine(violation));
    blocks.set(title, lines);
  }
  return [...blocks.values()].map((lines) => lines.join("\n"));
}

function count(amount: number, singular: string, plural: string): string {
  return `${amount} ${amount === 1 ? singular : plural}`;
}

/** Formats findings as text: failures first, then reported dynamic cycles, then a summary line. */
export function formatFindingsText(findings: CheckFindings): string {
  const blocks = [
    ...findings.runtimeCycles.map((cycle) => cycleBlock("FAIL runtime import cycle", cycle)),
    ...findings.gaps.map(gapBlock),
    ...ruleBlocks(findings.ruleViolations),
    ...findings.dynamicCycles.map((cycle) => cycleBlock("NOTE dynamic import cycle", cycle)),
  ];
  const summary = [
    `check ${findings.passed ? "passed" : "failed"}:`,
    `${count(findings.runtimeCycles.length, "runtime import cycle", "runtime import cycles")},`,
    `${count(findings.gaps.length, "gap", "gaps")},`,
    `${count(findings.ruleViolations.length, "rule violation", "rule violations")},`,
    `${count(findings.dynamicCycles.length, "dynamic import cycle", "dynamic import cycles")}`,
    "(dynamic cycles do not fail)",
  ].join(" ");
  return `${[...blocks, summary].join("\n\n")}\n`;
}
