export function median(x) {
  const a = x.slice().sort((a, b) => a - b),
    i = a.length >> 1;
  return a.length ? (a[i] + a[a.length - 1 - i]) / 2 : null;
}
export function match(a, b) {
  if (!a || !b) return -1;
  let best = -1;
  for (let shift = -2; shift <= 2; shift++) {
    let dot = 0,
      aa = 0,
      bb = 0;
    for (let i = 2; i < a.length - 2; i++) {
      const x = a[i],
        y = b[i + shift];
      dot += x * y;
      aa += x * x;
      bb += y * y;
    }
    if (aa * bb) best = Math.max(best, dot / Math.sqrt(aa * bb));
  }
  return best;
}
