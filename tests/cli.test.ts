import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const cliPath = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const packageVersion: string = JSON.parse(
  readFileSync(new URL("../package.json", import.meta.url), "utf8"),
).version;

function runCli(...args: Array<string>) {
  const result = Bun.spawnSync(["bun", cliPath, ...args]);
  return {
    exitCode: result.exitCode,
    stdout: result.stdout.toString(),
    stderr: result.stderr.toString(),
  };
}

describe("c4yourself", () => {
  test.each([[[]], [["--help"]], [["-h"]]])("prints help for %p", (args) => {
    const result = runCli(...args);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("c4yourself");
    expect(result.stdout).toContain("--help");
    expect(result.stdout).toContain("--version");
    expect(result.stderr).toBe("");
  });

  test("prints the package version for --version", () => {
    const result = runCli("--version");
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe(`${packageVersion}\n`);
    expect(result.stderr).toBe("");
  });

  test.each([[["--bogus"]], [["bogus"]]])("rejects %p on stderr", (args) => {
    const result = runCli(...args);
    expect(result.exitCode).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain(args[0]!);
    expect(result.stderr).toContain("c4yourself --help");
  });
});
