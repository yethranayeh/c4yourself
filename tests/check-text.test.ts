import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import type { CheckFindings } from "../src/check/findings.ts";
import { formatFindingsText } from "../src/check/text.ts";

const cliPath = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const fixturesPath = fileURLToPath(new URL("./fixtures", import.meta.url));

function runCheck(cwd: string, ...args: Array<string>) {
  const result = Bun.spawnSync(["bun", cliPath, "check", ...args], { cwd });
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

const staticCycleOutput = `error: runtime import cycle [conditions: default]
 --> src/a.ts:1:19
  |
1 | import { b } from "./b.js";
  |                   ^^^^^^^^ this import reaches src/b.ts
  |
note: and closes the cycle here
 --> src/b.ts:1:19
  |
1 | import { a } from "./a.js";
  |                   ^^^^^^^^ this import reaches src/a.ts
  |
  = help: break the cycle by moving one import inside a function, or by moving the shared code into a module outside the cycle

error: check failed: 1 runtime import cycle, 0 gaps, 0 rule violations, 0 dynamic import cycles (dynamic cycles do not fail)
`;

const dynamicCycleOutput = `warning: dynamic import cycle [conditions: default]
 --> src/a.ts:2:31
  |
2 |   const module = await import("./b.js");
  |                               ^^^^^^^^ this dynamic import reaches src/b.ts
  |
note: and closes the cycle here
 --> src/b.ts:1:23
  |
1 | import { loadB } from "./a.js";
  |                       ^^^^^^^^ this import reaches src/a.ts
  |
  = note: a dynamic edge closes this cycle, so it does not hold up loading

check passed: 0 runtime import cycles, 0 gaps, 0 rule violations, 1 dynamic import cycle (dynamic cycles do not fail)
`;

const unresolvedOutput = `error: unresolved import [conditions: default]
 --> src/main.ts:1:25
  |
1 | import { missing } from "./missing.js";
  |                         ^^^^^^^^^^^^^^ no file matches this specifier
  |
  = help: point the specifier at a file the tsconfig includes

error: unresolved import [conditions: default]
 --> src/main.ts:2:29
  |
2 | import { alsoMissing } from "#not-mapped";
  |                             ^^^^^^^^^^^^^ no file matches this specifier
  |
  = help: point the specifier at a file the tsconfig includes

error: check failed: 0 runtime import cycles, 2 gaps, 0 rule violations, 0 dynamic import cycles (dynamic cycles do not fail)
`;

const ruleViolationOutput = `error: rule violation: \`db never imports operations\` [conditions: bun]
 --> src/db/backend.ts:1:29
  |
1 | import { backendName } from "#backend";
  |                             ^^^^^^^^^^ this import reaches src/operations/bun-backend.ts

error: rule violation: \`db never imports operations\` [conditions: default, bun]
 --> src/db/row.ts:1:27
  |
1 | import type { Task } from "../operations/task.js";
  |                           ^^^^^^^^^^^^^^^^^^^^^^^ this type-only import reaches src/operations/task.ts

error: rule violation: \`db never imports operations\` [conditions: default, bun]
 --> src/db/store.ts:1:27
  |
1 | import { normalize } from "../operations/normalize.js";
  |                           ^^^^^^^^^^^^^^^^^^^^^^^^^^^^ this import reaches src/operations/normalize.ts

error: check failed: 0 runtime import cycles, 0 gaps, 3 rule violations, 0 dynamic import cycles (dynamic cycles do not fail)
`;

describe("c4yourself check diagnostics", () => {
  test("notes when a cycle's component holds more files than the printed cycle", () => {
    const findings: CheckFindings = {
      passed: false,
      runtimeCycles: [
        {
          steps: [
            { from: "src/a.ts", line: 1, specifier: "./b.js", kind: "runtime", to: "src/b.ts" },
            { from: "src/b.ts", line: 1, specifier: "./a.js", kind: "runtime", to: "src/a.ts" },
          ],
          files: ["src/a.ts", "src/b.ts", "src/c.ts"],
          conditions: [null],
        },
      ],
      gaps: [],
      ruleViolations: [],
      dynamicCycles: [],
    };
    const text = formatFindingsText(findings, {
      cwd: join(fixturesPath, "static-cycle"),
      color: false,
    });
    expect(text).toContain(
      "  |\n  = note: one cycle among 3 files that import each other\n  = help: break the cycle by moving one import inside a function, or by moving the shared code into a module outside the cycle",
    );
  });

  test("prints a runtime cycle as a snippet per step and fails", () => {
    const result = runCheck(join(fixturesPath, "static-cycle"));
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toBe("");
    expect(result.stdout).toBe(staticCycleOutput);
  });

  test("prints a dynamic cycle as a warning and passes", () => {
    const result = runCheck(join(fixturesPath, "dynamic-cycle"));
    expect(result.exitCode).toBe(0);
    expect(result.stderr).toBe("");
    expect(result.stdout).toBe(dynamicCycleOutput);
  });

  test("prints every unresolved import with its help line and fails", () => {
    const result = runCheck(join(fixturesPath, "unresolved"));
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toBe("");
    expect(result.stdout).toBe(unresolvedOutput);
  });

  test("prints each rule violation with the edge label and fails", () => {
    const result = runCheck(join(fixturesPath, "folder-rules"));
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toBe("");
    expect(result.stdout).toBe(ruleViolationOutput);
  });

  test("colors only when asked, and never on a pipe by default", () => {
    const plain = runCheck(join(fixturesPath, "static-cycle"));
    expect(plain.stdout).not.toContain("\x1b[");

    const colored = runCheck(join(fixturesPath, "static-cycle"), "--color", "always");
    expect(colored.stdout).toContain("\x1b[1m\x1b[91merror\x1b[0m");
    expect(colored.stdout).toContain("\x1b[1m\x1b[94m--> \x1b[0m");
  });

  test("rejects an unknown --color value", () => {
    const result = runCheck(join(fixturesPath, "static-cycle"), "--color", "bogus");
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).not.toBe("");
  });
});
