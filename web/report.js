import { median, match } from "./features.js";
const hour = 3600000,
  day = 24 * hour;
function stats(rows) {
  const a = {
    beats: 0,
    early: 0,
    pairs: 0,
    runs: 0,
    usable: 0,
    compared: 0,
    quiet: 0,
    other: 0,
    quietFlags: 0,
    otherFlags: 0,
  };
  for (const r of rows) {
    const f = r.features;
    if (!f) continue;
    a.beats += r.beats;
    a.compared += f.compared;
    a.usable += f.usable;
    const early = r.issues.filter((e) => e.kind.startsWith("Early")).length;
    a.early += early;
    a.pairs += r.issues.filter((e) => e.kind.startsWith("Short pair")).length;
    a.runs += r.issues.filter((e) =>
      /^(Abrupt|Short sequence)/.test(e.kind),
    ).length;
    if (f.move != null) {
      const key = f.quiet ? "quiet" : "other";
      a[key] += r.beats;
      a[key + "Flags"] += early;
    }
  }
  for (const key of ["bpm", "rmssd", "resp"]) {
    const vals = rows.map((r) => r.features?.[key]).filter(Number.isFinite);
    a[key] = median(vals);
    a[key + "N"] = vals.length;
  }
  return a;
}
// Keep compact hourly history in the same conditional write as the rolling review.
export function historyFor(history, rows, now) {
  const buckets = new Map();
  for (const r of rows) {
    const h = Math.floor(r.end / hour) * hour;
    if (!r.features || h > now) continue;
    if (!buckets.has(h)) buckets.set(h, []);
    buckets.get(h).push(r);
  }
  const next = Object.fromEntries(
    Object.entries(history).filter(([h]) => +h >= now - 32 * day),
  );
  for (const [h, group] of buckets)
    if (h >= now - day || !next[h]) next[h] = hourSummary(group);
  return next;
}
export function report(rows, history, now) {
  const current = stats(rows);
  const groups = [];
  for (const row of rows)
    for (const e of row.issues || []) {
      if (!e.shape || !e.kind.startsWith("Early")) continue;
      let g = groups.find((x) => match(x.shape, e.shape) >= 0.94);
      if (!g) {
        g = { shape: e.shape, n: 0 };
        groups.push(g);
      }
      g.n++;
      e.group = groups.indexOf(g) + 1;
    }
  const days = new Map(),
    cut = Math.floor((now - day) / hour) * hour;
  for (const [h, v] of Object.entries(history)) {
    if (+h >= cut || +h < cut - 30 * day) continue;
    const k = Math.floor((cut - 1 - h) / day);
    if (!days.has(k)) days.set(k, []);
    days.get(k).push(v);
  }
  const prior = [];
  for (const parts of days.values()) {
    const total = (k) => parts.reduce((n, p) => n + p[k], 0);
    if (total("usable") < 3600 || !total("beats")) continue;
    const prev = { rate: (100 * total("early")) / total("beats") };
    for (const k of ["bpm", "rmssd", "resp"])
      if (total(k + "N") >= 5)
        prev[k] = median(parts.map((p) => p[k]).filter(Number.isFinite));
    prior.push(prev);
  }
  const baseline = {};
  for (const k of ["rate", "bpm", "rmssd", "resp"]) {
    const values = prior.map((p) => p[k]).filter(Number.isFinite);
    if (values.length >= 3) baseline[k] = median(values);
  }
  return {
    current,
    baseline,
    days: prior.length,
    groups: groups.map((g) => g.n),
  };
}

// Store bounded pointers to the raw uploads. Keep the full counts even in busy hours.
export function hourSummary(rows) {
  const out = stats(rows);
  const rates = rows
    .flatMap((r) => r.rates || [])
    .sort((a, b) => a.first - b.first);
  if (rates.length)
    out.candle = [
      rates[0].open,
      rates.at(-1).close,
      Math.min(...rates.map((r) => r.low)),
      Math.max(...rates.map((r) => r.high)),
    ];
  const links = [];
  for (const row of rows)
    for (const e of row.issues) {
      if (!/^(Early|Short|Abrupt)/.test(e.kind)) continue;
      links.push([e.at, row.id, e.kind]);
    }
  out.links = links
    .sort(
      (a, b) =>
        Number(a[2].startsWith("Early")) - Number(b[2].startsWith("Early")) ||
        b[0] - a[0],
    )
    .slice(0, 8);
  return out;
}
