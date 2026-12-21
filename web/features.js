// Exploratory signal descriptors. All thresholds are engineering heuristics.
const sum = (x) => x.reduce((a, b) => a + b, 0);
export function median(x) {
  const a = x.slice().sort((a, b) => a - b),
    i = a.length >> 1;
  return a.length ? (a[i] + a[a.length - 1 - i]) / 2 : null;
}
function unit(x) {
  const m = sum(x) / x.length,
    y = x.map((v) => v - m),
    norm = Math.hypot(...y);
  return norm ? y.map((v) => v / norm) : null;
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
// Require a shared dominant periodicity in beat amplitude and RR timing.
function periodic(t, x) {
  const z = unit(x);
  if (!z) return null;
  const power = [];
  for (
    let f = 7;
    f <=
    Math.min(
      24,
      Math.floor(27000 / median(t.slice(1).map((a, i) => a - t[i]))),
    );
    f++
  ) {
    let a = 0,
      b = 0;
    for (let i = 0; i < t.length; i++) {
      const phase = ((t[i] - t[0]) * f * Math.PI) / 30000;
      a += z[i] * Math.sin(phase);
      b += z[i] * Math.cos(phase);
    }
    power.push([f, (2 * (a * a + b * b)) / x.length]);
  }
  const best = power.sort((a, b) => b[1] - a[1])[0];
  return best &&
    best[1] > 0.35 &&
    !power.some(([f, v]) => Math.abs(f - best[0]) > 1 && v > best[1] * 0.7)
    ? best[0]
    : null;
}
export function features({
  peaks,
  rr,
  y,
  time,
  unusable,
  belt,
  motion,
  acc,
  issues,
  sign,
}) {
  const seconds = (time.at(-1) - time[0]) / 1000;
  const move =
    motion.length >= seconds * 15 && seconds >= 30
      ? Math.round(
          Math.sqrt(
            sum(motion.map((x) => Math.min(x, 500) ** 2)) / motion.length,
          ),
        )
      : null;
  const quiet = move !== null && move < 35 && !motion.some((x) => x > 240);
  const clean = (a, b) => !unusable.subarray(a, b + 1).some(Boolean);
  const shape = peaks.map((p) =>
    p >= 22 && p + 22 < y.length && clean(p - 12, p + 12)
      ? unit(y.slice(p - 12, p + 13).map((x) => sign * x))
      : null,
  );
  const ref = shape.filter(Boolean);
  const template =
    ref.length >= 20
      ? unit(ref[0].map((_, j) => median(ref.map((x) => x[j]))))
      : null;
  const sim = shape.map((x) => match(x, template));
  const reliable = template && median(sim) > 0.9;
  const encode = (x) => x.map((v) => Math.round(v * 100));
  let compared = 0;
  if (reliable) {
    compared = ref.length;
    for (const e of issues) {
      if (!e.kind.startsWith("Early")) continue;
      const i = peaks.findIndex((p) => Math.round(time[p]) === e.at);
      if (!shape[i]) continue;
      e.shape = encode(shape[i]);
      e.reference = encode(template);
      e.detail += " · local shape correlation " + sim[i].toFixed(2);
    }
    // Only mark a pair or longer group with corroborated timing and dissimilar shapes.
    for (let i = 6; i < peaks.length - 2; i++) {
      const base = median(rr.slice(i - 6, i - 1));
      let j = i;
      while (
        j < peaks.length &&
        shape[j] &&
        sim[j] < 0.8 &&
        rr[j - 1] >= 280 &&
        rr[j - 1] < base * 0.83
      )
        j++;
      if (j - i < 2) continue;
      const seq = rr.slice(i - 1, j - 1);
      if (
        j < peaks.length &&
        rr[j - 1] >= 0.85 * base &&
        clean(peaks[i - 1], peaks[j]) &&
        move !== null &&
        !motion.some(
          (x, k) =>
            x > 160 && acc[k] > time[peaks[i - 1]] && acc[k] < time[peaks[j]],
        ) &&
        belt.some(
          (_, k) =>
            Math.abs(k - i) < 7 &&
            seq.every((r, q) => Math.abs(r - belt[k + q]) < 45),
        ) &&
        !issues.some(
          (e) =>
            e.kind.startsWith("Abrupt") &&
            e.at >= time[peaks[i]] - 100 &&
            e.at <= time[peaks[j]],
        )
      ) {
        issues.push({
          at: Math.round(time[peaks[i]]),
          kind:
            j - i === 2 ? "Short pair to review" : "Short sequence to review",
          detail:
            j -
            i +
            " short intervals with different beat shapes · " +
            seq.map(Math.round).join(" / ") +
            " ms",
          shape: encode(shape[i]),
          reference: encode(template),
        });
      }
      i = j - 1;
    }
  }
  const result = {
    move,
    quiet,
    compared,
    usable: Math.round((unusable.length - sum(unusable)) / 130),
  };
  const base = median(rr);
  if (
    seconds < 50 ||
    seconds > 70 ||
    !quiet ||
    !reliable ||
    issues.length ||
    !clean(0, y.length - 1) ||
    rr.length < 30 ||
    base < 400 ||
    base > 1500 ||
    Math.abs(belt.length - rr.length) > 4 ||
    Math.abs(median(belt) - base) > 35
  )
    return result;
  // Work on the strap intervals to avoid rounding ECG peaks to 1/130 s.
  const ok = belt.map((v) => v > base * 0.8 && v < base * 1.2);
  const diffs = belt
    .slice(1)
    .flatMap((v, i) => (ok[i] && ok[i + 1] ? [(v - belt[i]) ** 2] : []));
  if (diffs.length < 0.95 * (belt.length - 1)) return result;
  result.rmssd = Math.round(Math.sqrt(sum(diffs) / diffs.length));
  result.bpm = Math.round(60000 / median(belt));
  if (rr.every((v) => Math.abs(v - base) < 0.2 * base)) {
    const t = peaks.slice(1).map((p) => time[p]);
    const a = periodic(t, rr),
      b = periodic(
        t,
        peaks.slice(1).map((p) => Math.abs(y[p])),
      );
    if (a && b && Math.abs(a - b) <= 1) result.resp = a;
  }
  return result;
}
