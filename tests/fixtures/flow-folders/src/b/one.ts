import { backToA } from "../a/back.js";
import { deepInC } from "../c/one.js";
import { localB } from "./two.js";

export function fromB(callback: () => void): void {
  backToA();
  deepInC();
  localB();
  callback();
  JSON.stringify({});
}
