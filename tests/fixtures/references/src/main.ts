import { readFileSync } from "node:fs";

import { declared } from "./env.js";
import { helper, tag } from "./extra.js";

function local(): number {
  return 1;
}

class Box {
  constructor() {}
  open(): number {
    return local();
  }
  get state(): number {
    return 1;
  }
}

const box = new Box();
const target: Record<string, unknown> = {};

[1, 2].map(local);
const kept = local;
const object = {
  kept: local,
  local,
};
const list = [local];

function returnsLocal() {
  return local;
}

target.kept = local;

class Holder {
  kept = local;
}

const open = box.open;
const state = box.state;
const external = readFileSync;
const declaredUse = declared;
export const topLevel = helper;

local(1);
new Box();
void tag`x`;
export { declaredUse, external, helper, Holder, kept, list, object, open, returnsLocal, state };
