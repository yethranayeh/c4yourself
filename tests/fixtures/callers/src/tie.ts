function shared(): number {
  return 1;
}

function left(): number {
  return shared();
}

function right(): number {
  return shared();
}

export function tieEntry(): number {
  return left() + right();
}
