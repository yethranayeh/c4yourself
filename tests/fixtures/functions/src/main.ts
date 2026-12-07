import type { Env } from "./env.js";

const env: Env = { name: "fixture" };

export function load(path: string) {
  const parse = (value: string) => value.trim();
  const items = [path, env.name];
  items.map(() => 0);
  if (path !== "") {
    const later = () => 1;
    return parse(path) + later();
  }
  return parse(path);
}

export const handler = async () => {
  const inner = () => 1;
  return inner();
};

export class Config {
  constructor() {}

  run() {}

  get value() {
    return 1;
  }

  set value(next: number) {
    void next;
  }
}

export function pick(value: string): string;
export function pick(value: number): number;
export function pick(value: string | number): string | number {
  return value;
}

export const registry = {
  start() {},
  stop: () => {},
};

export const routes = { task: { run() {} } };

// prettier-ignore
export const lazy = (() => 1);

export const Widget = class {
  draw() {}
};

export class Holder {
  handlers = { start: () => {} };
}
