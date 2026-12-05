function require(name: string): number {
  return name.length;
}

export const b = require("./a.js");
