// Phone timestamps are local wall time. Use differences to avoid server timezone offsets.
const stamp = (s) => Date.parse(s + "Z");
export function rates(d) {
  const groups = new Map();
  const base = stamp(d.ECG.trim().split("\n").at(-1).split(";")[0]);
  for (const line of (d.HR || "").trim().split("\n")) {
    const [s, value] = line.split(";"),
      bpm = Number(value),
      at = d.end + stamp(s) - base;
    if (
      !Number.isFinite(at) ||
      !Number.isInteger(bpm) ||
      bpm < 1 ||
      bpm > 255 ||
      Math.abs(at - d.end) > 120000
    )
      continue;
    const k = Math.floor(at / 300000) * 300000;
    let g = groups.get(k);
    if (!g) {
      g = {
        k,
        first: at,
        last: at,
        open: bpm,
        close: bpm,
        low: bpm,
        high: bpm,
        peak: at,
      };
      groups.set(k, g);
    }
    if (at < g.first) {
      g.open = bpm;
      g.first = at;
    }
    if (at >= g.last) {
      g.close = bpm;
      g.last = at;
    }
    if (bpm > g.high) {
      g.high = bpm;
      g.peak = at;
    }
    g.low = Math.min(g.low, bpm);
  }
  return [...groups.values()];
}
