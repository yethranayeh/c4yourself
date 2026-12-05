const state = { b: 2, seenA: 0 };

void import("./a.cjs").then((moduleA) => {
  state.seenA = moduleA.default.a;
});

export = state;
