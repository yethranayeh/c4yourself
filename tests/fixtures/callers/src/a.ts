import { log } from "./b.js";

function apply(fn: (value: number) => number): number {
  return fn(1);
}

export function start(): number {
  return apply(log);
}

export function run(): number {
  return start();
}
