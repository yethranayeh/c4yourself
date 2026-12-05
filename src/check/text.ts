import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { GapReason, GraphEdge } from "../graph/build.ts";
import type {
  CheckFindings,
  ConditionSet,
  CycleFinding,
  GapFinding,
  RuleViolationFinding,
} from "./findings.ts";

export type FindingsTextOptions = { cwd: string; color: boolean };

type RenderContext = {
  cwd: string;
  color: boolean;
  cache: Map<string, Array<string> | null>;
};

type Severity = "error" | "warning";

type Snippet = {
  file: string;
  line: number;
  specifier: string;
  computed: boolean;
  label: string;
  color: string;
};

type Underline = { column: number; length: number };

type Attached = { label: "note" | "help"; text: string };

const reset = "\x1b[0m";
const bold = "\x1b[1m";
const red = "\x1b[1m\x1b[91m";
const yellow = "\x1b[1m\x1b[33m";
const blue = "\x1b[1m\x1b[94m";
const green = "\x1b[1m\x1b[92m";

const gapHeaders: Record<GapReason, string> = {
  unresolved: "unresolved import",
  computed: "computed import specifier",
  "declaration-without-source": "import resolves to a declaration without source",
};

const gapLabels: Record<GapReason, string> = {
  unresolved: "no file matches this specifier",
  computed: "not a string literal, so it cannot be resolved",
  "declaration-without-source": "this resolves to a declaration file with no source",
};

const gapAttached: Record<GapReason, Attached> = {
  unresolved: { label: "help", text: "point the specifier at a file the tsconfig includes" },
  computed: {
    label: "note",
    text: "only string literals can be resolved, so this import is a gap",
  },
  "declaration-without-source": {
    label: "note",
    text: "the tsconfig maps this import to a declaration file, which has no source to read",
  },
};

function paint(context: RenderContext, sequence: string, text: string): string {
  return context.color ? `${sequence}${text}${reset}` : text;
}

// The default set keeps each tsconfig's own conditions, an explicit set joins its names with "+"
function conditionsLabel(conditions: Array<ConditionSet>): string {
  const names = conditions.map((set) => (set === null ? "default" : set.join("+")));
  return `[conditions: ${names.join(", ")}]`;
}

function count(amount: number, singular: string, plural: string): string {
  return `${amount} ${amount === 1 ? singular : plural}`;
}

function severityColor(severity: Severity): string {
  return severity === "error" ? red : yellow;
}

function headerLine(context: RenderContext, severity: Severity, message: string): string {
  const word = paint(context, severityColor(severity), severity);
  return `${word}${paint(context, bold, `: ${message}`)}`;
}

function noteLine(context: RenderContext, text: string): string {
  return `${paint(context, green, "note")}: ${text}`;
}

function attachedLine(context: RenderContext, width: number, attached: Attached): string {
  const marker = `${paint(context, blue, "= ")}${paint(context, bold, attached.label)}: ${attached.text}`;
  return `${" ".repeat(width + 1)}${marker}`;
}

function gutter(context: RenderContext, width: number): string {
  return `${" ".repeat(width + 1)}${paint(context, blue, "|")}`;
}

function sourceLines(context: RenderContext, file: string): Array<string> | null {
  if (context.cache.has(file)) {
    return context.cache.get(file)!;
  }
  let lines: Array<string> | null = null;
  try {
    lines = readFileSync(join(context.cwd, file), "utf8").split(/\r?\n/);
  } catch {
    lines = null;
  }
  context.cache.set(file, lines);
  return lines;
}

// The quoted literal if it is there, else the expression, else the bare specifier
function underlineOf(sourceLine: string, snippet: Snippet): Underline | undefined {
  const quoted = [`"${snippet.specifier}"`, `'${snippet.specifier}'`, `\`${snippet.specifier}\``];
  const candidates = snippet.computed ? [snippet.specifier] : [...quoted, snippet.specifier];
  for (const candidate of candidates) {
    const index = candidate === "" ? -1 : sourceLine.indexOf(candidate);
    if (index !== -1) {
      return { column: index + 1, length: candidate.length };
    }
  }
  return undefined;
}

function edgeLabel(edge: GraphEdge): string {
  if (edge.kind === "erased") {
    return `this type-only import reaches ${edge.to}`;
  }
  if (edge.kind === "dynamic") {
    return `this dynamic import reaches ${edge.to}`;
  }
  return `this import reaches ${edge.to}`;
}

function snippetLines(context: RenderContext, width: number, snippet: Snippet): Array<string> {
  const lines = sourceLines(context, snippet.file);
  const sourceLine = lines === null ? undefined : lines[snippet.line - 1];
  const underline = sourceLine === undefined ? undefined : underlineOf(sourceLine, snippet);
  const column = underline === undefined ? 1 : underline.column;
  const arrow = `${" ".repeat(width)}${paint(context, blue, "--> ")}${snippet.file}:${snippet.line}:${column}`;
  if (sourceLine === undefined) {
    return [arrow];
  }
  const number = paint(context, blue, String(snippet.line).padStart(width));
  const result = [
    arrow,
    gutter(context, width),
    `${number} ${paint(context, blue, "|")} ${sourceLine}`,
  ];
  if (underline !== undefined) {
    const carets = paint(context, snippet.color, "^".repeat(underline.length));
    const label = paint(context, snippet.color, snippet.label);
    result.push(`${gutter(context, width)} ${" ".repeat(column - 1)}${carets} ${label}`);
  }
  return result;
}

function stepSnippet(step: GraphEdge, color: string): Snippet {
  return {
    file: step.from,
    line: step.line,
    specifier: step.specifier,
    computed: false,
    label: edgeLabel(step),
    color,
  };
}

function lineNumberWidth(lines: Array<number>): number {
  return String(lines.reduce((largest, line) => Math.max(largest, line), 1)).length;
}

function cycleAttached(
  context: RenderContext,
  cycle: CycleFinding,
  severity: Severity,
): Array<string> {
  const width = lineNumberWidth(cycle.steps.map((step) => step.line));
  const attached: Array<string> = [];
  if (cycle.files.length > cycle.steps.length) {
    const text = `one cycle among ${cycle.files.length} files that import each other`;
    attached.push(attachedLine(context, width, { label: "note", text }));
  }
  if (severity === "error") {
    const text =
      "break the cycle by moving one import inside a function, or by moving the shared code into a module outside the cycle";
    attached.push(attachedLine(context, width, { label: "help", text }));
  } else {
    const text = "a dynamic edge closes this cycle, so it does not hold up loading";
    attached.push(attachedLine(context, width, { label: "note", text }));
  }
  return attached;
}

function cycleLines(
  context: RenderContext,
  cycle: CycleFinding,
  severity: Severity,
): Array<string> {
  const width = lineNumberWidth(cycle.steps.map((step) => step.line));
  const first = cycle.steps[0]!;
  const title = severity === "error" ? "runtime import cycle" : "dynamic import cycle";
  const lines = [headerLine(context, severity, `${title} ${conditionsLabel(cycle.conditions)}`)];
  lines.push(...snippetLines(context, width, stepSnippet(first, severityColor(severity))));
  cycle.steps.slice(1).forEach((step, index, rest) => {
    const closes = index === rest.length - 1;
    lines.push(gutter(context, width));
    lines.push(
      noteLine(context, closes ? "and closes the cycle here" : "the cycle continues here"),
    );
    lines.push(...snippetLines(context, width, stepSnippet(step, green)));
  });
  const attached = cycleAttached(context, cycle, severity);
  if (attached.length > 0) {
    lines.push(gutter(context, width));
    lines.push(...attached);
  }
  return lines;
}

function gapLines(context: RenderContext, gap: GapFinding): Array<string> {
  const width = String(gap.line).length;
  return [
    headerLine(context, "error", `${gapHeaders[gap.reason]} ${conditionsLabel(gap.conditions)}`),
    ...snippetLines(context, width, {
      file: gap.from,
      line: gap.line,
      specifier: gap.specifier,
      computed: gap.reason === "computed",
      label: gapLabels[gap.reason],
      color: red,
    }),
    gutter(context, width),
    attachedLine(context, width, gapAttached[gap.reason]),
  ];
}

function ruleLines(context: RenderContext, violation: RuleViolationFinding): Array<string> {
  const width = String(violation.line).length;
  const title = `rule violation: \`${violation.rule}\` ${conditionsLabel(violation.conditions)}`;
  return [
    headerLine(context, "error", title),
    ...snippetLines(context, width, {
      file: violation.from,
      line: violation.line,
      specifier: violation.specifier,
      computed: false,
      label: edgeLabel(violation),
      color: red,
    }),
  ];
}

function summaryLine(context: RenderContext, findings: CheckFindings): string {
  const details = [
    `${count(findings.runtimeCycles.length, "runtime import cycle", "runtime import cycles")},`,
    `${count(findings.gaps.length, "gap", "gaps")},`,
    `${count(findings.ruleViolations.length, "rule violation", "rule violations")},`,
    `${count(findings.dynamicCycles.length, "dynamic import cycle", "dynamic import cycles")}`,
    "(dynamic cycles do not fail)",
  ].join(" ");
  if (findings.passed) {
    return `${paint(context, green, "check passed")}: ${details}`;
  }
  return `${paint(context, red, "error")}${paint(context, bold, `: check failed: ${details}`)}`;
}

/** Formats findings as compiler-style diagnostics in the current order, then a summary line. */
export function formatFindingsText(findings: CheckFindings, options: FindingsTextOptions): string {
  const context: RenderContext = {
    cwd: options.cwd,
    color: options.color,
    cache: new Map(),
  };
  const blocks = [
    ...findings.runtimeCycles.map((cycle) => cycleLines(context, cycle, "error")),
    ...findings.gaps.map((gap) => gapLines(context, gap)),
    ...findings.ruleViolations.map((violation) => ruleLines(context, violation)),
    ...findings.dynamicCycles.map((cycle) => cycleLines(context, cycle, "warning")),
  ].map((lines) => lines.join("\n"));
  blocks.push(summaryLine(context, findings));
  return `${blocks.join("\n\n")}\n`;
}
