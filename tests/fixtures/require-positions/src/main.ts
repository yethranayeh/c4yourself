declare function require(id: string): any;
const decorate = (_value: unknown) => (method: unknown) => method;

export const atLoad = require("./target.js");
export const later = () => require("./target.js");
export const immediate = (() => require("./target.js"))();

export class Positions extends require("./target.js").Base {
  static field = require("./target.js");
  static {
    require("./target.js");
  }
  field = require("./target.js");
  @decorate(require("./target.js"))
  [require("./target.js").name]() {
    return require("./target.js");
  }
}

export function outer() {
  return class Inner {
    static field = require("./target.js");
  };
}
