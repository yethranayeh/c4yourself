import { describe, expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import type { FunctionConditionGraph } from "../src/graph/functions.ts";

const cliPath = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const fixturePath = fileURLToPath(new URL("./fixtures/specifiers", import.meta.url));

function onlyGraph(): FunctionConditionGraph {
  const result = Bun.spawnSync(["bun", cliPath, "graph", "--level", "functions", "tsconfig.json"], {
    cwd: fixturePath,
  });
  expect(result.exitCode).toBe(0);
  expect(result.stderr.toString()).toBe("");
  const document = JSON.parse(result.stdout.toString());
  expect(document.graphs).toHaveLength(1);
  return document.graphs[0]!;
}

describe("c4yourself graph --level functions (specifier grouping)", () => {
  test("keeps the grouping a property access or call needs and drops the rest", () => {
    const graph = onlyGraph();
    const specifiers = [...graph.edges, ...graph.externals, ...graph.gaps].map(
      (record) => record.specifier,
    );
    expect(specifiers.sort()).toEqual([
      "(aliases ?? []).some",
      "(await load()).some",
      "(flag ? first : second)",
      "(flag ? items : []).some",
      "(items && []).some",
      "(items = []).some",
      "(items || []).some",
      "(left + right).toFixed",
      "(records ?? {})[key]",
      "(void 0, items).some",
      "Box",
      "box.open",
      "holder",
      "holder(...).Thing",
      "load",
      "make",
      "make(...).open",
      "makeCallback",
      "makeCallback(...)",
    ]);
  });
});
