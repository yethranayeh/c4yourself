import { fromB } from "../b/one.js";
import { local } from "./local.js";

export function first(callback: () => void): void {
  fromB(() => {});
  local();
  callback();
  Math.max(1, 2);
}
