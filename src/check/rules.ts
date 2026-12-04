import { relative, resolve, sep } from "node:path";

import type { ConditionGraph, GraphEdge } from "../graph/build.ts";
import type { FolderRule } from "./config.ts";

import { globToRegExp } from "./glob.ts";

/** An edge that breaks a folder rule, with the rule's name. */
export type RuleViolation = { rule: string } & GraphEdge;

/** Folder rules and the folders their globs and the graph's paths are relative to. */
export type RuleCheck = { rules: Array<FolderRule>; folder: string; cwd: string };

function matchesAny(patterns: Array<RegExp>, path: string): boolean {
  return patterns.some((pattern) => pattern.test(path));
}

/** Returns a function that lists the edges of a condition graph that break a rule. Every edge kind counts. */
export function ruleViolationFinder(
  check: RuleCheck,
): (graph: ConditionGraph) => Array<RuleViolation> {
  const rules = check.rules.map((rule) => ({
    name: rule.name,
    from: rule.from.map(globToRegExp),
    never: rule.never.map(globToRegExp),
  }));
  // Graph paths are relative to the working directory, globs to the config file's folder
  const toRulePath = (path: string) =>
    relative(check.folder, resolve(check.cwd, path)).split(sep).join("/");

  return (graph) =>
    graph.edges.flatMap((edge) => {
      const from = toRulePath(edge.from);
      const to = toRulePath(edge.to);
      return rules
        .filter((rule) => matchesAny(rule.from, from) && matchesAny(rule.never, to))
        .map((rule) => ({ rule: rule.name, ...edge }));
    });
}
