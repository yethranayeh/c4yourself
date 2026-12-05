class Loader {
  static moduleA = import("./a.js");
}

const moduleA = await Loader.moduleA;

export const b = 2;
export const seenA = moduleA.a;
