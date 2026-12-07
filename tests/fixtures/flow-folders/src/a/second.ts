import { first } from "./first.js";

export function second(): void {
  first(() => {});
  Date.now();
}
