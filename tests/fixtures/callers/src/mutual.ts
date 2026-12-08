function ping(): number {
  return pong();
}

function pong(): number {
  return ping();
}
