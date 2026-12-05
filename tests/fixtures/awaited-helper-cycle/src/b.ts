async function loadA() {
  return import("./a.js");
}

const moduleA = await loadA();

export const b = 2;
export const seenA = moduleA.a;
