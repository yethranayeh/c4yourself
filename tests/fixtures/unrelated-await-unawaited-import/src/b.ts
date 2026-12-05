export let seenA = 0;

void import("./a.js").then((moduleA) => {
  seenA = moduleA.a;
});
await Promise.resolve();

export const b = 2;
