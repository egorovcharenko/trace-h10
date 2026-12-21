function renderReport(d, events, open) {
  const box = document.getElementById("daily"),
    body = document.getElementById("reportBody");
  body.replaceChildren();
  box.hidden = !d.report?.current.beats;
  if (box.hidden) return;
  const { current: c, baseline, days, groups } = d.report;
  function el(tag, text, parent = body) {
    const node = document.createElement(tag);
    node.textContent = text;
    parent.append(node);
    return node;
  }
  const pct = (n, total) =>
    total ? ((100 * n) / total).toFixed(3) + "%" : "—";
  const count = (n) => n.toLocaleString();
  const quantity = (n, label) => n + " " + label + (n === 1 ? "" : "s");
  document.getElementById("reportTitle").textContent = [
    "Daily report",
    quantity(c.early, "early flag"),
    quantity(c.pairs, "pair"),
    quantity(c.runs, "sequence"),
  ].join(" · ");
  el(
    "p",
    count(c.beats) +
      " detected beats · " +
      count(c.compared) +
      " compared with local templates · " +
      (c.usable / 3600).toFixed(1) +
      " h after excluding detected noise",
  );
  el(
    "p",
    `OpenHolter · ${Math.floor(c.assessed / 60)} min assessed · ${c.early} early + ${c.shapeOnly} shape only. Across both groups · ${c.ves} VES · ${c.sves} SVES · ${c.unknown} unclassified.`,
  );
  const table = el("table", "");
  const row = (values, cell = "td") => {
    const tr = el("tr", "", table);
    for (const v of values) el(cell, v, tr);
  };
  row(["Measure", "Last 24 h", "Prior 30 d"], "th");
  row([
    "Early flags / beats",
    pct(c.early, c.beats),
    baseline.rate == null ? "—" : baseline.rate.toFixed(3) + "%",
  ]);
  for (const [key, title, unit] of [
    ["bpm", "Quiet HR", " bpm"],
    ["rmssd", "Quiet HRV · RMSSD", " ms"],
    ["resp", "Breathing¹", " /min"],
  ]) {
    const format = (x) => (x == null ? "—" : Math.round(x) + unit);
    row([
      title,
      format(c[key + "N"] >= 5 ? c[key] : null),
      format(baseline[key]),
    ]);
  }
  el(
    "p",
    days +
      " prior days with at least one hour of usable data. Baselines need 3 qualifying days. Quiet medians need 5 clean segments. " +
      c.rmssdN +
      " qualified for HRV. ¹Experimental breathing estimates require agreement across multiple signals. " +
      c.respN +
      " qualified.",
  );
  el("h3", "Movement and timing");
  el(
    "p",
    "Early flags during quiet periods · " +
      c.quietFlags +
      " / " +
      count(c.quiet) +
      " beats (" +
      pct(c.quietFlags, c.quiet) +
      "). Other movement levels · " +
      c.otherFlags +
      " / " +
      count(c.other) +
      " (" +
      pct(c.otherFlags, c.other) +
      "). Motion can cause false flags.",
  );
  const data = d.rows.slice().reverse();
  const night = data.filter((r) => {
    const h = new Date(r.end).getHours();
    return h >= 0 && h < 6 && Number.isFinite(r.features?.bpm);
  });
  if (night.length >= 5) {
    const values = night.map((r) => r.features.bpm).sort((a, b) => a - b);
    el(
      "p",
      "Midnight to 6 am local time · quiet HR median " +
        Math.round(
          (values[values.length >> 1] + values[(values.length - 1) >> 1]) / 2,
        ) +
        " bpm across " +
        night.length +
        " segments. Quiet periods may include time awake.",
    );
  }
  const drops = [];
  for (let i = 1; i < data.length; i++) {
    const prev = data[i - 1],
      r = data[i];
    if (!(
      prev.features?.move >= 80 &&
      r.features?.quiet &&
      r.start - prev.end < 2500 &&
      r.start >= prev.end - 1000
    ))
      continue;
    const a = prev.rates?.at(-1),
      b = r.rates?.at(-1);
    if (a && b && a.close >= 100 && Math.abs(b.last - a.last - 60000) < 5000)
      drops.push(b.close - a.close);
  }
  if (drops.length)
    el(
      "p",
      "Heart rate change after movement · " +
        (drops.reduce((x, y) => x + y, 0) / drops.length).toFixed(1) +
        " bpm over about a minute, averaged over " +
        quantity(drops.length, "transition") +
        ". Exercise end times are unknown.",
    );
  el("h3", "Review strips");
  const links = el("div", "");
  function link(label, e) {
    const button = el("button", label, links);
    button.onclick = () => open(e);
  }
  for (const [i, n] of groups.entries()) {
    const e = events.find((x) => x.group === i + 1);
    if (e) link("Shape " + (i + 1) + " · " + n, e);
  }
  for (const e of events.filter((x) => x.pair || x.sequence))
    link(
      (e.pair ? "Pair" : e.sequence + " beats") +
        " · " +
        e.kind +
        " · " +
        new Date(e.at).toLocaleTimeString(),
      e,
    );
  if (!links.childElementCount) el("p", "No grouped strips available.");
  el(
    "p",
    "Select a shape to see its latest example. Matching shapes can have different causes. Flags can be missed or false, especially at upload boundaries. Counts describe reviewed segments only and cannot establish PVC burden or diagnose a rhythm.",
  );
}
function renderShape(e) {
  const box = document.getElementById("shape");
  box.replaceChildren();
  box.hidden = !e.shape || !e.reference;
  if (box.hidden) return;
  const text = document.createElement("small");
  text.textContent =
    (e.group ? "Shape " + e.group + " · " : "") +
    "Flagged beat in orange, segment template in teal · normalized, 185 ms";
  box.append(text);
  const ns = "http://www.w3.org/2000/svg",
    svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 280 94");
  svg.setAttribute("aria-label", "Normalized waveform comparison");
  svg.setAttribute("role", "img");
  for (const [x, color] of [
    [e.reference, "#078477"],
    [e.shape, "#c7530a"],
  ]) {
    const line = document.createElementNS(ns, "polyline");
    line.setAttribute(
      "points",
      x.map((v, i) => 8 + i * 11 + "," + (47 - v * 0.44)).join(" "),
    );
    line.setAttribute("fill", "none");
    line.setAttribute("stroke", color);
    line.setAttribute("stroke-width", "2");
    svg.append(line);
  }
  box.append(svg);
}
