import { readFileSync } from "node:fs";

import { helper, overloaded } from "./b.js";
import { readPort } from "./env.js";

function local(): number {
  return 1;
}

export function recurse(depth: number): number {
  if (depth === 0) {
    return local();
  }
  return recurse(depth - 1);
}

export function usesHelper(): string {
  const alias = helper;
  return alias("x") + helper("y");
}

export function usesOverload(): string | number {
  return overloaded("x");
}

class Base {
  constructor() {}
  run(): void {}
}

export class Derived extends Base {
  constructor() {
    super();
  }
  run(): void {
    super.run();
  }
}

export class Station {
  constructor() {}
  static open(): Station {
    return new Station();
  }
  get state(): string {
    return "";
  }
  start(): void {}
}

export function usesStation(station: Station): void {
  station.start();
  Station.open();
  const state = station.state;
  void state;
}

export function throughCallback(): Array<number> {
  return [1, 2].map((value) => local() + value);
}

export function outer(): number {
  const inner = () => local();
  return inner();
}

export function indirect(callback: () => void): void {
  callback();
}

export function external(): number {
  return Math.max(readPort(), readFileSync("x", "utf8").length);
}

export function computedCall(handlers: Record<string, unknown>, key: string): void {
  handlers[key]();
}

function tagged(strings: TemplateStringsArray): string {
  return strings[0] ?? "";
}

export function usesTag(): string {
  return tagged`x`;
}

export function usesCall(): number {
  return local.call(null);
}

export class Empty {}

export function makesEmpty(): Empty {
  return new Empty();
}

export const atLoad = local();

export const iife = (() => local())();
