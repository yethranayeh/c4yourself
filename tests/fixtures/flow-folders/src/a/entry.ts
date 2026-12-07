import { first } from "./first.js";
import { second } from "./second.js";
import { fromC } from "../c/one.js";
import { other } from "./other.js";

export function run(): void {
  first(() => {});
  second();
  fromC();
  other();
}
