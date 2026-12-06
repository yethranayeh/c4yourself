export async function loadA(): Promise<number> {
  const module = await import("./a.js");
  return module.a;
}

export const b = 2;
