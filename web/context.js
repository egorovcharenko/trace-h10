// Bounded display statistics computed once per upload. No raw waveforms here.
export function contextFor(d, f) {
  const vals = (key) =>
    (d[key] || "")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((r) => r.split(";"));
  const intervals = vals("RR")
    .map((r) => Number(r[1]))
    .filter((x) => x >= 250 && x < 2000);
  const hist = new Uint8Array(70);
  for (const v of intervals) {
    const k = Math.floor((v - 250) / 25);
    hist[k] = Math.min(255, hist[k] + 1);
  }
  const density = [];
  hist.forEach((n, i) => {
    if (n) density.push(i, n);
  });
  const out = { density };
  if (Number.isFinite(f.rmssd) && intervals.length >= 30) {
    const sorted = intervals.slice().sort((a, b) => a - b),
      mid = sorted[sorted.length >> 1];
    const kept = intervals.filter((x) => Math.abs(x - mid) < 0.2 * mid);
    if (kept.length >= 0.95 * intervals.length) {
      const avg = kept.reduce((a, b) => a + b, 0) / kept.length;
      out.sd = Math.round(
        Math.sqrt(
          kept.reduce((a, b) => a + (b - avg) ** 2, 0) / (kept.length - 1),
        ),
      );
    }
  }
  const acc = vals("ACC");
  if (f.quiet && acc.length >= 500) {
    const v = [2, 3, 4].map((i) =>
      Math.round(acc.reduce((s, r) => s + Number(r[i]), 0) / acc.length),
    );
    const length = Math.hypot(...v);
    if (length >= 875 && length <= 1125) {
      const top = v.map(Math.abs).indexOf(Math.max(...v.map(Math.abs)));
      if (Math.abs(v[top]) / length > 0.82)
        out.pose =
          top === 0
            ? "Upright"
            : top === 1
              ? "Side"
              : v[2] > 0
                ? "Back"
                : "Front";
    }
  }
  return out;
}
