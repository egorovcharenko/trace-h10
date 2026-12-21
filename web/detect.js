import { features } from "./features.js";
// Research-only ranking of review strips. Model and limitations in models/README.md.
import fs from "node:fs";
import * as ort from "onnxruntime-web/wasm";
ort.env.wasm.numThreads = 1;
let session;
async function loadModel() {
  session ??= ort.InferenceSession.create(
    fs.readFileSync("models/resnet1d.onnx"),
  ).catch((e) => {
    session = null;
    throw e;
  });
  return session;
}
let checked;
export async function ready() {
  if (checked) return true;
  const model = await loadModel();
  const { logits } = await model.run({
    morph: new ort.Tensor("float32", new Float32Array(180), [1, 1, 180]),
    rr: new ort.Tensor("float32", Float32Array.of(1, 1), [1, 2]),
  });
  checked = logits.data.length === 3 && logits.data.every(Number.isFinite);
  return checked;
}
function median(a) {
  const x = a.slice().sort((a, b) => a - b);
  return x[x.length >> 1] || 0;
}
function windowAt(v, p, fs) {
  const x = [];
  for (let k = -90; k < 90; k++) {
    const pos = p + (k * fs) / 360,
      j = Math.floor(pos);
    x.push(v[j] + (v[j + 1] - v[j]) * (pos - j));
  }
  const first = x[0],
    rise = (x.at(-1) - first) / 179;
  const centered = x.map((f, i) => f - first - i * rise);
  const mu = centered.reduce((a, b) => a + b) / 180;
  const sd =
    Math.sqrt(centered.reduce((a, b) => a + (b - mu) ** 2, 0) / 180) || 1;
  return centered.map((f) => (f - mu) / sd);
}
export async function detect(d) {
  const rows = (k) =>
    (d[k] || "")
      .trim()
      .split("\n")
      .filter(Boolean)
      .map((r) => r.split(";"));
  const e = rows("ECG"),
    a = rows("ACC"),
    v = e.map((r) => +r[3]),
    time = e.map((r) => d.end + (r[1] - e.at(-1)[1]) / 1e6);
  const issues = [],
    noise = [],
    peaks = [],
    unusable = new Uint8Array(e.length);
  const acc = a.map((r) => Date.parse(r[0]) - Date.parse(e[0][0]) + time[0]);
  const motion = a.map((r, i) =>
    i
      ? Math.hypot(r[2] - a[i - 1][2], r[3] - a[i - 1][3], r[4] - a[i - 1][4])
      : 0,
  );
  function issue(i, kind, detail) {
    issues.push({ at: Math.round(time[i]), kind, detail });
  }
  for (let i = 0; i < v.length; i++) {
    const gap = i && time[i] - time[i - 1] > 12;
    if (
      gap ||
      Math.abs(v[i]) > 5000 ||
      (i && Math.abs(v[i] - v[i - 1]) > 2000)
    ) {
      unusable.fill(1, Math.max(0, i - 65), i + 66);
      if (!noise.length || i - noise.at(-1) > 130) {
        let m = i;
        if (!gap)
          for (let j = i; j < Math.min(i + 30, v.length); j++)
            if (Math.abs(v[j]) > Math.abs(v[m])) m = j;
        const moved = motion.some(
          (x, j) => x > 200 && Math.abs(acc[j] - time[m]) < 300,
        );
        issue(
          m,
          gap ? "Signal gap" : "Signal disturbance",
          gap
            ? Math.round(time[i] - time[i - 1]) + " ms between samples"
            : v[m] + " µV peak" + (moved ? " · motion nearby" : ""),
        );
      }
      noise.push(i);
    }
  }
  for (let i = 0; i + 260 < v.length; i += 260) {
    const part = v.slice(i, i + 260);
    if (Math.max(...part) - Math.min(...part) < 40) {
      unusable.fill(1, i, i + 260);
      issue(i, "Signal disturbance", "Very little signal for 2 seconds");
    }
  }
  const y = v.map((x, i) =>
    i < 10 || i >= v.length - 10
      ? 0
      : (v[i - 1] + 2 * x + v[i + 1]) / 4 -
        v.slice(i - 10, i + 11).reduce((a, b) => a + b) / 21,
  );
  const sign =
    median(
      Array.from({ length: Math.floor(y.length / 260) }, (_, i) => {
        const s = y.slice(i * 260, i * 260 + 260);
        return Math.max(...s) + Math.min(...s);
      }),
    ) < 0
      ? -1
      : 1;
  const mag = y.map((x) => Math.abs(x));
  for (let i = 0; i < v.length; i += 650) {
    const w = mag.slice(Math.max(0, i - 260), i + 910).sort((x, y) => x - y);
    const limit = Math.max(
      65,
      w[w.length >> 1] * 4,
      w[Math.floor(0.98 * w.length)] * 0.48,
    );
    for (let j = i; j < Math.min(i + 650, v.length); j++) {
      if (
        unusable[j] ||
        mag[j] < limit ||
        mag[j] < mag[j - 1] ||
        mag[j] <= mag[j + 1]
      )
        continue;
      if (j - peaks.at(-1) < 34) {
        if (mag[j] > mag[peaks.at(-1)]) peaks[peaks.length - 1] = j;
      } else peaks.push(j);
    }
  }
  const rr = peaks.slice(1).map((p, i) => time[p] - time[peaks[i]]);
  const belt = rows("RR").map((r) => Number(r[1]));
  // Abrupt clusters only. Do not flag a steady elevated heart rate.
  for (let i = 6; i < rr.length - 4; i++) {
    const base = median(rr.slice(i - 6, i));
    if (base < 600 || rr[i - 1] < base * 0.87) continue;
    let j = i;
    while (j < rr.length && rr[j] < Math.min(490, base * 0.76) && rr[j] > 260)
      j++;
    if (j - i < 3 || j >= rr.length || rr[j] < base * 0.85) continue;
    if (unusable.slice(peaks[i], peaks[j] + 1).some(Boolean)) continue;
    const same = belt.some(
      (x, k) =>
        Math.abs(k - i) < 7 &&
        rr.slice(i, j).every((r, q) => Math.abs(r - belt[k + q]) < 45),
    );
    if (
      same &&
      !motion.some(
        (x, k) =>
          x > 240 &&
          acc[k] > time[peaks[i]] - 300 &&
          acc[k] < time[peaks[j]] + 300,
      )
    )
      issue(
        peaks[i + 1],
        "Abrupt rate change",
        j - i + " short intervals · strap timing agrees",
      );
    i = j;
  }
  const candidates = [];
  for (let i = 4; i < peaks.length - 2; i++) {
    const p = peaks[i],
      pre = rr[i - 1],
      post = rr[i],
      base = median(rr.slice(Math.max(0, i - 10), i + 6));
    if (
      pre < 280 ||
      pre > base * 0.85 ||
      post < base * 1.08 ||
      post > base * 1.85 ||
      p < 35 ||
      p + 35 >= v.length
    )
      continue;
    if (unusable.slice(peaks[i - 1], peaks[i + 1] + 1).some(Boolean)) continue;
    if (motion.some((x, j) => x > 240 && Math.abs(acc[j] - time[p]) < 400))
      continue;
    // Require timing corroboration in the independently reported RR stream.
    if (
      !belt.some(
        (x, j) =>
          Math.abs(j - i) < 7 &&
          Math.abs(x - pre) < 55 &&
          Math.abs(belt[j + 1] - post) < 65,
      )
    )
      continue;
    candidates.push({ p, pre, post, base });
  }
  if (candidates.length) {
    const model = await loadModel();
    const morph = candidates.flatMap((c) =>
      windowAt(v, c.p, 130).map((x) => sign * x),
    );
    const ratios = candidates.flatMap((c) => [c.pre / c.base, c.post / c.base]);
    const n = candidates.length;
    const { logits } = await model.run({
      morph: new ort.Tensor("float32", Float32Array.from(morph), [n, 1, 180]),
      rr: new ort.Tensor("float32", Float32Array.from(ratios), [n, 2]),
    });
    candidates.forEach(({ p, pre, post }, i) => {
      const [a, b, c] = logits.data.slice(i * 3, i * 3 + 3);
      if (1 / (1 + Math.exp(a - b) + Math.exp(c - b)) >= 0.9)
        issue(
          p,
          "Early beat to review",
          Math.round(pre) +
            " → " +
            Math.round(post) +
            " ms · ECG and strap timing agree",
        );
    });
  }
  return {
    features: features({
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
    }),
    issues,
    beats: peaks.length,
    candidates: candidates.length,
    hr: rows("HR").length,
    acc: a.length,
    rr: belt.length,
    ecg: e.length,
  };
}
