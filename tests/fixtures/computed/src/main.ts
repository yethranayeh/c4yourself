declare function require(id: string): unknown;

const target = "./target.js";

export const viaImport = () => import(target);
export const viaRequire = () => require(target);
export const viaTemplate = () => import(`./target.js`);
export const viaLiteralRequire = () => require("./target.js");
