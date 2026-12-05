import moduleB = require("./b.cjs");

export = { a: 1, sum: () => 1 + moduleB.b };
