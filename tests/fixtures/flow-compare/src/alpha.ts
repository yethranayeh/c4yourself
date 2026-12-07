import { helper } from "./helper.ts";

export function alpha(callback: () => void): void {
  callback();
  helper();
}
