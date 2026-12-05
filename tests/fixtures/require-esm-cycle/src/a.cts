declare function require(id: string): any;

const moduleB = require("./b.mjs");

export = { a: 1, sum: () => 1 + moduleB.b };
