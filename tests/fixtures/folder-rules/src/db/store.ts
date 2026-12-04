import { normalize } from "../operations/normalize.js";

export const store = (value: string): string => normalize(value);
