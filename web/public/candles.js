function renderRate(rows, now, selected, openStrip) {
  const chart = document.getElementById("rates"),
    label = document.getElementById("rateValue"),
    w = chart.clientWidth,
    h = chart.clientHeight,
    dpr = window.devicePixelRatio || 1;
  const minutes = w < 600 ? 15 : 5,
    span = minutes * 60000,
    day = 86400000,
    start = now - day;
  const buckets = new Map();
  for (const row of rows)
    for (const r of row.rates || []) {
      if (r.last < start || r.first > now) continue;
      const k = Math.floor(r.k / span) * span,
        g = buckets.get(k);
      if (!g) {
        buckets.set(k, { ...r, k, row });
        continue;
      }
      if (r.first < g.first) {
        g.first = r.first;
        g.open = r.open;
      }
      if (r.last > g.last) {
        g.last = r.last;
        g.close = r.close;
      }
      if (r.high > g.high) {
        g.high = r.high;
        g.peak = r.peak;
        g.row = row;
      }
      g.low = Math.min(g.low, r.low);
    }
  const bars = [...buckets.values()].sort((a, b) => a.k - b.k);
  const x = (t) => (w * (t - start)) / day;
  const min = Math.min(...bars.map((b) => b.low)),
    max = Math.max(...bars.map((b) => b.high));
  const step = max - min > 100 ? 40 : max - min > 45 ? 20 : 10;
  const bottom = Math.max(0, Math.floor((min - 3) / step) * step),
    top = Math.ceil((max + 3) / step) * step;
  const y = (n) => 12 + ((h - 24) * (top - n)) / (top - bottom);
  chart.width = w * dpr;
  chart.height = h * dpr;
  const c = chart.getContext("2d");
  c.scale(dpr, dpr);
  c.font = "11px system-ui";
  const clock = (t) =>
    new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const summary = bars.length
    ? min + "–" + max + " bpm · " + minutes + " min candles"
    : "No heart rate readings";
  const describe = (b) =>
    clock(b.k) +
    " · " +
    b.open +
    " → " +
    b.close +
    " bpm · low " +
    b.low +
    " · high " +
    b.high;
  const center = (b) =>
    Math.max(
      1,
      Math.min(
        w - 1,
        x((Math.max(start, b.k) + Math.min(now, b.k + span)) / 2),
      ),
    );
  const chosen = selected && buckets.get(Math.floor(selected.at / span) * span);
  let cursor = chosen || null;
  function draw(b) {
    c.clearRect(0, 0, w, h);
    label.textContent = b ? describe(b) : summary;
    chart.setAttribute(
      "aria-label",
      "Heart rate. " +
        label.textContent +
        ". Use left and right arrows to explore. Enter opens the ECG near the peak.",
    );
    if (!bars.length) return;
    for (let n = bottom; n <= top; n += step) {
      c.fillStyle = "#e7eeed";
      c.fillRect(0, Math.round(y(n)), w, 1);
      c.fillStyle = "#5b7374";
      c.fillText(n, 1, y(n) - 3);
    }
    for (let i = 1; i < 24; i += 1) {
      c.fillStyle = "#edf2f1";
      c.fillRect(Math.round((w * i) / 24), 0, 1, h);
    }
    const width = Math.max(1, ((w * span) / day) * 0.72);
    for (const g of bars) {
      const cx = center(g);
      c.fillStyle = g.close >= g.open ? "#078477" : "#53649b";
      c.fillRect(cx - 0.55, y(g.high), 1.1, Math.max(1, y(g.low) - y(g.high)));
      c.fillRect(
        cx - width / 2,
        y(Math.max(g.open, g.close)),
        width,
        Math.max(2, Math.abs(y(g.open) - y(g.close))),
      );
    }
    if (b) {
      const pos = center(b);
      c.fillStyle = "#153e46";
      c.fillRect(pos - 0.5, 0, 1, h);
      c.beginPath();
      c.arc(pos, y(b.high), 3.5, 0, Math.PI * 2);
      c.fill();
    }
  }
  function locate(e) {
    const px = e.clientX - chart.getBoundingClientRect().left;
    return (
      buckets.get(Math.floor((start + (px / w) * day) / span) * span) || null
    );
  }
  function show(b) {
    if (!b) return;
    const at = Math.max(b.row.start, Math.min(b.peak, b.row.end));
    openStrip({
      row: b.row,
      at,
      kind: "Heart rate",
      detail:
        "Peak " + b.high + " bpm · range " + b.low + "–" + b.high + " bpm",
    });
  }
  chart.onpointermove = (e) => draw(locate(e));
  chart.onpointerleave = () => draw(cursor);
  chart.onclick = (e) => show(locate(e));
  chart.onkeydown = (e) => {
    if (!bars.length) return;
    if (e.key === "Enter") return show(cursor);
    if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
    e.preventDefault();
    const right = e.key === "ArrowRight";
    const i = cursor
      ? bars.indexOf(cursor) + (right ? 1 : -1)
      : right
        ? 0
        : bars.length - 1;
    cursor = bars[Math.max(0, Math.min(i, bars.length - 1))];
    draw(cursor);
  };
  draw(cursor);
}
