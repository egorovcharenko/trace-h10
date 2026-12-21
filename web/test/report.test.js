import assert from "node:assert/strict";
import test from "node:test";
import { features, match } from "../features.js";
import { report, historyFor } from "../report.js";
function signal(pair = 0) {
  const peaks = [52];
  for (let i = 1; i < 74; i++)
    peaks.push(peaks.at(-1) + (i >= 10 && i < 10 + pair ? 60 : 104));
  const time = Array.from({ length: 7800 }, (_, i) => (i * 1000) / 130),
    y = time.map(() => 0);
  peaks.forEach((p, i) => {
    if (i >= 10 && i < 10 + pair) y.fill(120, p - 5, p + 6);
    else y[p] = 500;
  });
  const rr = peaks.slice(1).map((p, i) => time[p] - time[peaks[i]]);
  return {
    peaks,
    time,
    y,
    rr,
    sign: 1,
    belt: rr.map(Math.round),
    unusable: new Uint8Array(7800),
    motion: Array(1500).fill(10),
    acc: Array.from({ length: 1500 }, (_, i) => i * 40),
    issues: [],
  };
}
test("quiet RR, missing ACC, motion and noise gates", () => {
  const d = signal();
  const f = features(d);
  assert.equal(f.bpm, 75);
  assert.equal(f.rmssd, 0);
  assert.equal(f.resp, undefined);
  d.belt = d.belt.map((v, i) => (i % 2 ? v + 10 : v - 10));
  assert.equal(features(d).rmssd, 20);
  assert.equal(features({ ...d, motion: [] }).rmssd, undefined);
  d.motion[40] = 300;
  assert.equal(features(d).bpm, undefined);
  d.motion[40] = 0;
  d.unusable[10] = 1;
  assert.equal(features(d).bpm, undefined);
});
test("pairs and sequences need matching strap timing and waveform differences", () => {
  for (const n of [2, 3, 4]) {
    const d = signal(n);
    features(d);
    assert.equal(d.issues.length, 1);
    assert.match(d.issues[0].kind, n === 2 ? /pair/ : /sequence/);
    assert.ok(match(d.issues[0].shape, d.issues[0].reference) < 0.8);
    const bad = signal(n);
    bad.belt.fill(800);
    features(bad);
    assert.equal(bad.issues.length, 0);
    const noisy = signal(n);
    noisy.motion[200] = 300;
    features(noisy);
    assert.equal(noisy.issues.length, 0);
  }
});
test("history replaces hourly buckets, ignores gaps and never includes current day", () => {
  const now = Date.UTC(2026, 5, 1),
    hour = 36e5;
  const rows = Array.from({ length: 61 }, (_, i) => ({
    end: now - (i + 1) * 60000,
    beats: 75,
    issues: [],
    features: {
      quiet: true,
      move: 10,
      usable: 60,
      compared: 70,
      rmssd: 35,
      bpm: 75,
    },
  }));
  const shape = Array.from({ length: 25 }, (_, i) => (i === 12 ? 80 : 0));
  for (const i of [1, 2])
    rows[i].issues.push({ kind: "Early beat to review", shape });
  let history = {};
  for (let i = 0; i < 4; i++) {
    const at = now - 24 * hour * i;
    history = historyFor(
      history,
      rows.map((r) => ({ ...r, end: r.end - 24 * hour * i })),
      at,
    );
  }
  const r = report(rows, history, now);
  assert.deepEqual(r.groups, [2]);
  assert.equal(r.days, 3);
  assert.equal(r.baseline.bpm, 75);
  assert.deepEqual(historyFor(history, rows, now), history);
  assert.equal(report([], {}, now).current.beats, 0);
  assert.deepEqual(historyFor(history, [], now + 34 * 24 * hour), {});
});
import { month } from "../day.js";
import { hourSummary } from "../report.js";
test("month excludes stale hours and keeps rate extrema and priority strips", async () => {
  const now = Date.UTC(2026, 3, 4);
  const hour = 3600000;
  const row = {
    id: "example",
    beats: 80,
    issues: Array.from({ length: 10 }, (_, i) => ({
      kind: "Early beat to review",
      at: i,
    })),
    features: { usable: 60, compared: 76, move: 8, quiet: true },
    rates: [
      { first: 2, open: 72, close: 74, low: 61, high: 85 },
      { first: 1, open: 65, close: 72, low: 56, high: 75 },
    ],
  };
  row.issues.push({ kind: "Short pair to review", at: 1 });
  const h = hourSummary([row]);
  assert.equal(h.early, 10);
  assert.equal(h.links.length, 8);
  assert.equal(h.links[0][2], "Short pair to review");
  assert.deepEqual(h.candle, [65, 74, 56, 85]);
  const data = await month(now, async () => ({
    history: { [now - hour]: h, [now - 32 * 24 * hour]: h, [now + hour]: h },
  }));
  assert.deepEqual(data.hours, [[now - hour, h]]);
});
