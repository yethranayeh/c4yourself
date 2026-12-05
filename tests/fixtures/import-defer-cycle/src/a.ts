import defer * as moduleB from "./b.js";

export const a = 1;
export const sum = () => a + moduleB.b;
