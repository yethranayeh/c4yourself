const moduleA = await import("./a.js");

export const b = 2;
export const seenA = moduleA.a;
