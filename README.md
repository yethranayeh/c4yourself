# c4yourself

A way to _see_ your codebase for yourself. A map generated from your (agent's) code, starting from the perspective of the whole system down to a single function, like as if you were going from Earth to a street level view in Google Earth.

The project is meant to read a TypeScript project with the TypeScript compiler and build a graph of its packages, modules, functions and calls, and of the flows that pass through them. You zoom through the graph in a browser, or query it from a script or an agent and get the same answer for the same code. Its levels follow the [C4 model](https://c4model.com) and its dynamic diagrams.

The aim is to _never_ draw anything in the map by hand so as to avoid drift and staleness.

> It's quite annoying that agents produce documentation that is prone to go stale even from day 1.

## License

MIT
