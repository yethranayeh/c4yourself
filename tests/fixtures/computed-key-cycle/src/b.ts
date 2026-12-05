class Named {
  [(await import("./a.js")).a]() {
    return 1;
  }
}

export const b = 2;
export const named = new Named();
