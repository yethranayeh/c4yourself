export let seenA = 0;

class Loader {
  static {
    void import("./a.js").then((moduleA) => {
      seenA = moduleA.a;
    });
  }
}

export const b = 2;
export const loader = new Loader();
