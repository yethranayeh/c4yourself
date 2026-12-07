function leaf(): number {
  return 1;
}

function sink(callback: () => void): number {
  callback();
  const size = Math.max(1, 2);
  return leaf() + size;
}

export function top(): number {
  return sink(() => {});
}
