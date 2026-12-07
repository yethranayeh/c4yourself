function ping(count: number): number {
  if (count === 0) {
    return 0;
  }
  return pong(count - 1);
}

function pong(count: number): number {
  return ping(count);
}

export function cycleEntry(): number {
  return ping(2);
}
