function shared(): number {
  return 1;
}

function left(): number {
  return shared();
}

function right(): number {
  return shared();
}

export function diamondEntry(): number {
  const a = left();
  const b = right();
  return a + b + shared();
}
