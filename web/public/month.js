// Use calendar dates so a daylight saving change doesn't add or drop a day.
function calendarDays({ now, hours }) {
  const key = (t) => new Date(t).toDateString();
  const med = (xs) => {
    const a = xs.filter(Number.isFinite).sort((a, b) => a - b);
    return a.length
      ? Math.round((a[(a.length - 1) >> 1] + a[a.length >> 1]) / 2)
      : null;
  };
  const days = Array.from({ length: 30 }, (_, i) => {
    const date = new Date(now);
    date.setHours(12, 0, 0, 0);
    date.setDate(date.getDate() + i - 29);
    return { date, key: key(date), parts: [] };
  });
  const map = new Map(days.map((d) => [d.key, d]));
  for (const [t, h] of hours) map.get(key(t))?.parts.push(h);
  for (const d of days) {
    const total = (k) => d.parts.reduce((n, x) => n + (x[k] || 0), 0);
    for (const k of [
      "beats",
      "usable",
      "assessed",
      "shapeOnly",
      "ves",
      "sves",
      "unknown",
      "early",
      "runs",
      "pairs",
    ])
      d[k] = total(k);
    d.links = d.parts.flatMap((p) => p.links || []).sort((a, b) => b[0] - a[0]);
    d.count = d.beats ? d.early : null;
    d.flags = d.early + d.shapeOnly;
    d.rate = d.beats ? (100 * d.early) / d.beats : null;
    d.coverage = d.parts.length ? d.usable / 3600 : null;
    d.hrv = total("rmssdN") >= 5 ? med(d.parts.map((p) => p.rmssd)) : null;
    d.quiet = total("bpmN") >= 5 ? med(d.parts.map((p) => p.bpm)) : null;
    const candles = d.parts.map((p) => p.candle).filter(Boolean);
    if (candles.length)
      d.hr = [
        candles[0][0],
        candles.at(-1)[1],
        Math.min(...candles.map((c) => c[2])),
        Math.max(...candles.map((c) => c[3])),
      ];
  }
  return days;
}
function monthTotals(days) {
  const recorded = days.filter((d) => d.parts.length);
  const sum = (key) => recorded.reduce((s, d) => s + d[key], 0);
  const values = recorded
    .map((d) => d.hrv)
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  const n = values.length,
    beats = sum("beats"),
    early = sum("early");
  return {
    recorded,
    beats,
    early,
    shapeOnly: sum("shapeOnly"),
    assessed: sum("assessed"),
    pairs: sum("pairs"),
    runs: sum("runs"),
    rate: beats ? (100 * early) / beats : null,
    hrv: n ? (values[(n - 1) >> 1] + values[n >> 1]) / 2 : null,
    hrvDays: n,
  };
}

function setupMonth() {
  const chart = $("monthChart"),
    panel = $("monthView"),
    metric = $("monthMetric");
  let days = [],
    picked = null,
    version = 0;
  const date = (d) =>
    d.date.toLocaleDateString([], { month: "short", day: "numeric" });
  const make = (p, tag, txt, cls) => {
    const e = document.createElement(tag);
    e.textContent = txt || "";
    if (cls) e.className = cls;
    p.append(e);
    return e;
  };
  const value = (d, k) =>
    d[k] == null
      ? "—"
      : k === "count"
        ? String(d.count) + " early flags"
        : k === "hr"
          ? d.hr[2] + "–" + d.hr[3] + " bpm"
          : k === "rate"
            ? d.rate.toFixed(3) + "%"
            : k === "coverage"
              ? Math.floor(d.usable / 3600) +
                "h " +
                Math.floor((d.usable % 3600) / 60) +
                "m"
              : d[k] + (k === "hrv" ? " ms" : " bpm");
  function clearStrip() {
    seq++;
    selected = null;
    points = [];
    motion = [];
    $("detail").hidden = true;
  }
  function breakdown(active) {
    const summary = $("monthSummary"),
      body = $("dayRows"),
      table = $("dayTable");
    const t = monthTotals(days);
    summary.replaceChildren();
    body.replaceChildren();
    table.hidden = panel.hidden || !t.recorded.length;
    summary.hidden = table.hidden;
    if (table.hidden) return;
    for (const [label, main, note] of [
      [
        "Early-beat flags",
        t.beats ? t.early.toLocaleString() : "—",
        t.beats ? t.beats.toLocaleString() + " beats" : "No detected beats",
      ],
      ["Early-flag rate", value(t, "rate"), "Across all beats"],
      [
        "Median quiet HRV",
        value(t, "hrv"),
        t.hrvDays + " qualifying " + (t.hrvDays === 1 ? "day" : "days"),
      ],
      [
        "Pairs / sequences",
        t.pairs + " / " + t.runs,
        t.shapeOnly + " shape-only flags",
      ],
    ]) {
      const cell = make(summary, "div");
      make(cell, "small", label);
      make(cell, "strong", main);
      make(cell, "small", note);
    }
    for (const d of t.recorded.reverse()) {
      const row = make(body, "tr");
      if (d === active) row.className = "currentDate";
      const th = make(row, "th");
      th.scope = "row";
      const button = make(th, "button", date(d));
      button.setAttribute("aria-pressed", String(d === active));
      button.onclick = () => {
        picked = d.key;
        clearStrip();
        render();
        $("monthDay").focus({ preventScroll: true });
        $("monthDay").scrollIntoView({ block: "center", behavior: "smooth" });
      };
      for (const [val, cls] of [
        [d.beats ? String(d.early) : "—", d.early ? "flagCount" : ""],
        [value(d, "rate"), "extraDay"],
        [value(d, "hrv"), ""],
        [d.quiet == null ? "—" : String(d.quiet), ""],
        [d.pairs + " / " + d.runs, "extraDay"],
        [d.beats.toLocaleString(), "extraDay"],
        [
          Math.floor(d.usable / 3600) +
            "h " +
            Math.floor((d.usable % 3600) / 60) +
            "m",
          "",
        ],
      ])
        make(row, "td", val, cls);
    }
  }

  function linkedCharts(active, k) {
    const panel = $("linkedCharts"),
      readout = $("trendReadout");
    panel.replaceChildren();
    const grids = [chart];
    function inspect(d) {
      readout.textContent =
        date(d) +
        " · " +
        (d.parts.length
          ? (d.count == null ? "—" : d.count) +
            " early " +
            (d.count === 1 ? "flag" : "flags") +
            " · HRV " +
            value(d, "hrv") +
            " · " +
            value(d, "coverage") +
            " usable"
          : "No recording");
      const i = days.indexOf(d);
      for (const grid of grids) {
        grid.querySelector(".inspecting")?.classList.remove("inspecting");
        grid.children[i]?.classList.add("inspecting");
      }
    }
    for (const [key, title] of [
      ["count", "Early-beat flags"],
      ["hrv", "Quiet HRV · ms"],
    ]) {
      if (key === k) continue;
      const top = Math.max(1, ...days.map((d) => d[key] ?? 0));
      const header = make(panel, "div", "", "trendHeading");
      make(header, "b", title);
      make(header, "small", key === "count" ? "Daily count" : "Daily RMSSD");
      const plot = make(panel, "div", "", "monthPlot linkedPlot");
      const scale = make(plot, "div", "", "linkedScale");
      make(scale, "span", String(top));
      make(scale, "span", "0");
      const grid = make(plot, "div", "", "linkedGrid " + key);
      grids.push(grid);
      for (const [i, d] of days.entries()) {
        const b = make(grid, "button", "", "linkedDay");
        const v = d[key];
        b.setAttribute(
          "aria-label",
          date(d) + " · " + title + " · " + (v ?? "Unavailable"),
        );
        b.setAttribute("aria-pressed", String(d === active));
        b.tabIndex = -1;
        b.onclick = () => chart.children[i].click();
        if (v == null) {
          make(b, "span", "", "emptyDay");
          continue;
        }
        const height = (76 * v) / top;
        const bar = make(b, "span", "", "linkedBar");
        bar.style.height = height + "%";
        const label = make(b, "b", String(v), "linkedNumber");
        label.style.bottom = height + "%";
        if (v > 999) label.classList.add("bigValue");
      }
    }
    for (const grid of grids) {
      grid.onpointerleave = () => inspect(active);
      grid.onfocusout = () => inspect(active);
      for (const [i, b] of Array.from(grid.children).entries()) {
        b.onpointerenter = () => inspect(days[i]);
        b.onfocus = () => inspect(days[i]);
        if (grid === chart) {
          b.onkeydown = (e) => {
            if (!["ArrowLeft", "ArrowRight"].includes(e.key)) return;
            e.preventDefault();
            chart.children[
              Math.min(29, Math.max(0, i + (e.key === "ArrowLeft" ? -1 : 1)))
            ].focus({ preventScroll: true });
          };
        }
      }
    }
    inspect(active);
  }

  function render() {
    if (!days.length) return;
    const active =
      days.find((d) => d.key === picked) ||
      days.findLast((d) => d.parts.length) ||
      days.at(-1);
    breakdown(active);
    const k = metric.value,
      all = days.flatMap((d) => d[k] ?? []),
      lo =
        k === "hr"
          ? Math.max(0, Math.floor((Math.min(...all) - 3) / 10) * 10)
          : 0;
    const hi =
      k === "count"
        ? Math.max(2, Math.ceil(Math.max(...all) / 2) * 2)
        : k === "coverage"
          ? Math.max(24, ...all)
          : k === "rate"
            ? Math.max(0.01, Math.ceil(Math.max(...all) * 100) / 100)
            : Math.ceil((Math.max(...all) + 3) / 10) * 10;
    const y = (v) => (100 * (v - lo)) / (hi - lo);
    chart.replaceChildren();
    const labels = $("monthScale");
    labels.replaceChildren();
    if (all.length)
      for (const f of [1, 0.5, 0])
        make(
          labels,
          "span",
          String(+(lo + f * (hi - lo)).toFixed(k === "rate" ? 3 : 1)),
        );
    const axis = $("monthAxis");
    axis.replaceChildren();
    for (const i of [0, 7, 14, 21, 29]) make(axis, "span", date(days[i]));
    for (const d of days) {
      const b = make(chart, "button", "", "monthDay");
      const label =
        date(d) +
        " · " +
        (d.parts.length
          ? value(d, k) +
            " · " +
            value(d, "count") +
            " · quiet HRV " +
            value(d, "hrv") +
            " · " +
            value(d, "coverage") +
            " usable"
          : "No recording");
      b.title = label;
      b.setAttribute("aria-label", label);
      b.setAttribute("aria-pressed", String(d === active));
      b.onclick = () => {
        picked = d.key;
        clearStrip();
        render();
        chart.children[days.indexOf(d)].focus({ preventScroll: true });
      };
      const line = (bottom, height, cls) => {
        const e = make(b, "span", "", cls);
        e.style.bottom = bottom + "%";
        e.style.height = height + "%";
      };
      if (d.flags) make(b, "span", "", "flagDot");
      if (d[k] == null) {
        make(b, "span", "", "noSample");
        continue;
      }
      if (k === "hr") {
        const [a, z, l, h] = d.hr;
        line(y(l), y(h) - y(l), "wick");
        line(
          y(Math.min(a, z)),
          Math.abs(y(a) - y(z)),
          z < a ? "bar fall" : "bar",
        );
      } else line(0, y(d[k]), "bar");
    }
    linkedCharts(active, k);
    $("monthNote").textContent =
      (all.length ? "" : "No qualifying values. ") +
      (k === "count"
        ? "Early-beat flags per recorded day. "
        : k === "hr"
          ? "Daily first and last readings with low and high. "
          : k === "rate"
            ? "Early flags as a percentage of detected beats. "
            : k === "hrv"
              ? "Median hourly RMSSD during quiet periods. "
              : "Usable recording time in hours. ") +
      "Orange dots mark OpenHolter flags. Dashes indicate missing values.";
    const detail = $("monthDay");
    detail.replaceChildren();
    make(
      detail,
      "h2",
      date(active) + (active === days.at(-1) ? " · Today" : ""),
    );
    if (!active.parts.length) {
      make(detail, "p", "No reviewed recordings on this date.");
      return;
    }
    const grid = make(detail, "div", "", "monthStats");
    for (const [title, x] of [
      ["Usable time", value(active, "coverage")],
      ["Heart rate", value(active, "hr")],
      ["Quiet HR", value(active, "quiet")],
      ["Quiet HRV", value(active, "hrv")],
      ["OpenHolter", Math.floor(active.assessed / 60) + " min assessed"],
      [
        "All labels",
        active.beats
          ? active.ves +
            " VES · " +
            active.sves +
            " SVES · " +
            active.unknown +
            " other"
          : "—",
      ],
      ["Shape only", active.beats ? active.shapeOnly : "—"],
      [
        "Early flags",
        !active.beats ? "—" : active.early + " · " + value(active, "rate"),
      ],
      ["Pairs / sequences", active.pairs + " / " + active.runs],
    ]) {
      const cell = make(grid, "div");
      make(cell, "small", title);
      make(cell, "b", String(x));
    }
    make(
      detail,
      "p",
      active.beats.toLocaleString() +
        " detected beats. Counts cover recorded time only. Flags are experimental and can be missed or false.",
    );
    const links = make(detail, "div", "", "monthLinks");
    for (const [at, id, kind, reason] of active.links) {
      const b = make(
        links,
        "button",
        time(at) + " · " + kind + (reason ? " · " + reason : ""),
      );
      b.onclick = run(() =>
        choose(
          {
            at,
            kind,
            row: { id },
            archive: true,
            detail:
              reason || new Date(at).toLocaleDateString() + " · Single upload",
          },
          true,
        ),
      );
    }
    if (active.flags > active.links.length)
      make(
        detail,
        "small",
        active.links.length + " of " + active.flags + " strips available.",
      );
  }
  function change(on) {
    version++;
    clearStrip();
    panel.hidden = !on;
    $("dayTable").hidden = true;
    $("status").hidden = on;
    $("dayView").hidden = on;
    $("list").hidden = on;
    $("layout").classList.toggle("archived", on);
    $("dayButton").setAttribute("aria-pressed", String(!on));
    $("monthButton").setAttribute("aria-pressed", String(on));
    $("rangeTitle").textContent = on ? "Last 30 days" : "Last 24 hours";
    $("coverage").textContent = "Loading…";
    if (!on) timeline();
    run(refresh)();
  }
  $("dayButton").onclick = () => {
    if (!panel.hidden) change(false);
  };
  $("monthButton").onclick = () => {
    if (panel.hidden) change(true);
  };
  metric.onchange = render;
  return {
    active: () => !panel.hidden,
    async update() {
      const id = ++version;
      const data = await get("view=month");
      if (!signed || id !== version || panel.hidden) return;
      days = calendarDays(data);
      circadian(data);
      if (picked && !days.some((d) => d.key === picked)) {
        picked = null;
        clearStrip();
      }
      const n = days.filter((d) => d.parts.length).length;
      $("coverage").textContent =
        n +
        " of 30 days recorded · " +
        (days.reduce((n, d) => n + d.usable, 0) / 3600).toFixed(1) +
        " h usable";
      render();
    },
    clear() {
      version++;
      days = [];
      $("clockChart").replaceChildren();
      $("clockNote").textContent = "";
      $("clockMetric").onchange = null;
      $("linkedCharts").replaceChildren();
      $("trendReadout").textContent = "";
      $("dayRows").replaceChildren();
      $("monthSummary").replaceChildren();
      $("dayTable").hidden = true;
      picked = null;
      chart.replaceChildren();
      $("monthDay").replaceChildren();
    },
  };
}
