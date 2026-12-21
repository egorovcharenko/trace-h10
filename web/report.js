import { median, match } from "./features.js";
const hour = 3600000,
  day = 24 * hour;
function stats(rows) {
  const a = {
    beats: 0,
    early: 0,
    shapeOnly: 0,
    assessed: 0,
    ves: 0,
    sves: 0,
    unknown: 0,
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
    a.assessed += f.assessed;
    for (const e of r.issues) {
      if (!e.label) continue;
      a[e.label === "VES" ? "ves" : e.label === "SVES" ? "sves" : "unknown"]++;
      if (!e.premature) a.shapeOnly++;
      if (e.pair) a.pairs++;
      if (e.sequence) a.runs++;
    }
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
export function report(rows, history, now) {
  const current = stats(rows);
  const groups = [];
  for (const row of rows)
    for (const e of row.issues || []) {
      if (!e.shape || !e.label) continue;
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
