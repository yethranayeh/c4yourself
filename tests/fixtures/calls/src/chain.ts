import { execFileSync } from "node:child_process";

class Box {
  constructor() {}
  open(): number {
    return 1;
  }
}

function make(): Box {
  return new Box();
}

export function chained(): void {
  make().open();
}

export function announces(): void {
  console.log("x");
}

export function readTrimmed(): string {
  return execFileSync("git", ["config", "user.name"], {
    encoding: "utf-8",
    timeout: 60_000,
    maxBuffer: 1024 * 1024,
  }).trim();
}

export function joins(): string {
  return [1, 2].join(",");
}

export function owns(): boolean {
  return { value: 1 }.hasOwnProperty("value");
}
