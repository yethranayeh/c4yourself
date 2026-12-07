import { alpha } from "./alpha.ts";
import { common } from "./common.ts";
import { trail } from "./trail.ts";
import { zeta } from "./zeta.ts";

export function listEntry(callback: () => void): void {
  zeta();
  alpha(callback);
  common();
  trail();
}
