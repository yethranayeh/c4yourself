declare function require(id: string): any;

function readA(): number {
  return require("./a.cjs").a;
}

export = { b: 2, seenA: readA() };
