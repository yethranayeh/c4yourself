export async function loadB(): Promise<number> {
  const module = await import("./b.js");
  return module.b;
}
