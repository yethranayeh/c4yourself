import { mock } from "bun:test";

// The shape a TypeScript 7 module has: a version, without the compiler API
mock.module("typescript", () => ({ default: { version: "7.0.2" } }));
