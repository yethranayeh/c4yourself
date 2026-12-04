import { first } from "./shared-a.js";

export const second = (): number => first() - 1;
