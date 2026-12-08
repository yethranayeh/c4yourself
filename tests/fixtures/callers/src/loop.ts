export function loop(count: number): number {
  if (count === 0) {
    return 0;
  }
  return loop(count - 1);
}
