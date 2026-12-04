import { writeFileSync } from "node:fs";

// Running this module leaves a marker file and ends the process
writeFileSync("side-effect-ran.txt", "ran");
process.exit(42);
