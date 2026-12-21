// Sleep analysis runs independently of the rolling ECG review.
function setupRest() {
  const canvas = $("restChart"),
    range = $("restRange");
  let rows = [],
    now = 0,
    results = {},
    at = null,
    version = 0,
    focus = 0,
    openStrip,
    shown = [],
    loaded = false,
    unavailable = false;
  const names = ["Back", "Left", "Right", "Front", "Upright", "Moving"];
  const stages = ["Awake", "NREM", "REM", "Sleep"];

  const colors = [
    "#458ac1",
    "#397b67",
    "#8974af",
    "#ac7250",
    "#60747b",
    "#ca842d",
    "#458677",
  ];
  const median = (a) => {
    const x = a.filter(Number.isFinite).sort((a, b) => a - b);
    return x.length
      ? Math.round((x[(x.length - 1) >> 1] + x[x.length >> 1]) / 2)
      : null;
  };
  const duration = (s) =>
    Math.floor(s / 3600) + "h " + Math.floor((s % 3600) / 60) + "m";
  const val = (n, u) => (n == null ? "—" : n + u);
  const clock = (t) =>
    new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  function add(parent, tag, text, cls) {
    const n = document.createElement(tag);
    n.textContent = text;
    if (cls) n.className = cls;
    parent.append(n);
    return n;
  }
  const early = (r) => r.issues.filter((e) => e.kind.startsWith("Early"));
  const partner = (r) => results[r.id];
  const pending = (r) => loaded && !unavailable && !partner(r);
  const waitColor = "#f6ca76";
  function sleepText(r) {
    if (unavailable) return "Sleep data unavailable";
    if (!loaded) return "Loading sleep";
    if (pending(r)) return "Sleep analysis pending";
    const labels = [...new Set((partner(r)?.sleep || []).map((e) => e[1]))];
    return labels.length
      ? "Sleep estimate · " + labels.join(" / ")
      : "Sleep unclassified";
  }
  const pose = (r) => {
    const p = partner(r)?.positions;
    if (p) {
      const v = Math.max(...p);
      if (v >= (0.6 * (r.end - r.start)) / 1000) return names[p.indexOf(v)];
    }
    return (
      r.extra?.pose ||
      (!r.features?.quiet && r.features?.move != null ? "Moving" : null)
    );
  };
  const hr = (r) => r.features?.bpm ?? r.rates?.at(-1)?.close;
  const resp = (r) => partner(r)?.breathing ?? r.features?.resp;
  const valid = (r) =>
    Math.max(0, Math.min(r.features?.usable ?? 0, (r.end - r.start) / 1000));
  function selectRange() {
    let start = now - 86400000,
      end = now;
    if (range.value === "night") {
      const night = new Date(now);
      if (night.getHours() < 20) night.setDate(night.getDate() - 1);
      night.setHours(20, 0, 0, 0);
      const morning = new Date(night);
      morning.setDate(morning.getDate() + 1);
      morning.setHours(10);
      start = Math.max(start, +night);
      end = Math.min(now, +morning);
    }
    shown = rows
      .filter((r) => r.end > start && r.start < end)
      .slice()
      .sort((a, b) => a.start - b.start);
    if (range.value === "fit" && shown.length) {
      start = Math.max(start, shown[0].start);
      end = Math.min(now, shown.at(-1).end);
    }
    return [start, end];
  }
  function read(r) {
    $("restValue").textContent = r
      ? clock(r.end) +
        " · " +
        val(hr(r), " bpm") +
        " · HRV " +
        val(r.features?.rmssd, " ms") +
        " · " +
        (pose(r) || "Position unknown") +
        " · " +
        val(resp(r), " breaths/min") +
        " · " +
        early(r).length +
        " early flags · " +
        sleepText(r)
      : "No reviewed recording at this time";
  }
  function sleepPlot(start, end) {
    const chart = $("sleepGraph"),
      w = chart.clientWidth,
      h = chart.clientHeight;
    if (!w) return;
    const d = devicePixelRatio || 1,
      c = chart.getContext("2d");
    chart.width = w * d;
    chart.height = h * d;
    c.scale(d, d);
    const left = 65,
      span = w - left - 4,
      x = (t) => left + (span * (t - start)) / Math.max(1, end - start);
    const stagesY = { Awake: 13, REM: 36, NREM: 59, Sleep: 83 };
    const stagesName = {
      Awake: "Awake",
      REM: "REM",
      NREM: "Non-REM",
      Sleep: "Unstaged",
    };
    const inks = {
      Awake: "#bf650c",
      REM: "#8750b7",
      NREM: "#1559a0",
      Sleep: "#0b857a",
    };
    c.font = "11px system-ui";
    c.textBaseline = "middle";
    c.fillStyle = "#edf2f4";
    c.fillRect(left, 2, span, 92);
    const epochs = shown
      .flatMap((r) =>
        (partner(r)?.sleep || []).map(([t, label]) => ({ t, label, row: r })),
      )
      .filter((e) => e.t >= start && e.t < end)
      .sort((a, b) => a.t - b.t);
    c.save();
    c.beginPath();
    c.rect(left, 2, span, 92);
    c.clip();
    if (loaded && !unavailable) {
      for (const r of shown) {
        c.fillStyle = pending(r) ? waitColor : "#ced9e2";
        c.fillRect(
          Math.floor(x(r.start)),
          2,
          Math.max(1, Math.ceil(x(r.end)) - Math.floor(x(r.start))),
          92,
        );
      }
      c.save();
      c.beginPath();
      for (const r of shown.filter(pending))
        c.rect(x(r.start), 2, Math.max(1, x(r.end) - x(r.start)), 92);
      c.clip();
      c.strokeStyle = "#b98738";
      c.beginPath();
      for (let i = left - 96; i < w; i += 8) {
        c.moveTo(i, 94);
        c.lineTo(i + 92, 2);
      }
      c.stroke();
      c.restore();
    }
    const runs = [];
    for (const { t, label } of epochs) {
      const prev = runs.at(-1);
      if (prev && prev.label === label && Math.abs(t - prev.end) < 1000)
        prev.end = t + 30000;
      else runs.push({ start: t, end: t + 30000, label });
    }
    for (const r of runs) {
      c.fillStyle = "#fbfcff";
      c.fillRect(x(r.start), 2, x(r.end) - x(r.start) + 0.25, 92);
    }
    for (const y of Object.values(stagesY)) {
      c.fillStyle = "#61768b22";
      c.fillRect(left, y, span, 1);
    }
    c.strokeStyle = "#91a1ae";
    c.setLineDash([2, 4]);
    c.beginPath();
    c.moveTo(left, 71);
    c.lineTo(w, 71);
    c.stroke();
    c.setLineDash([]);
    c.lineJoin = "round";
    c.lineCap = "round";
    let prev;
    for (const r of runs) {
      const a = x(r.start),
        b = x(r.end),
        y = stagesY[r.label],
        color = inks[r.label];
      if (
        prev &&
        Math.abs(r.start - prev.end) < 1000 &&
        prev.label !== "Sleep" &&
        r.label !== "Sleep"
      ) {
        c.strokeStyle = "#8b9db5";
        c.lineWidth = 1.5;
        c.beginPath();
        c.moveTo(a, stagesY[prev.label]);
        c.lineTo(a, y);
        c.stroke();
      }
      c.strokeStyle = color;
      c.lineWidth = 3.5;
      if (r.label === "Sleep") c.setLineDash([4, 4]);
      c.beginPath();
      c.moveTo(a, y);
      c.lineTo(b, y);
      c.stroke();
      c.setLineDash([]);
      prev = r;
    }
    c.restore();
    for (const [name, y] of Object.entries(stagesY)) {
      c.fillStyle = inks[name];
      c.fillText(stagesName[name], 0, y);
    }
    const ticks = w < 540 ? 3 : 6;
    c.fillStyle = "#506570";
    for (let i = 0; i <= ticks; i++) {
      c.textAlign = i === 0 ? "left" : i === ticks ? "right" : "center";
      const t = start + (i * (end - start)) / ticks;
      c.fillText(clock(t), x(t), 106);
    }
    const value = $("sleepReadout");
    const resting = epochs.length
      ? ["REM", "NREM"]
          .map(
            (k) =>
              stagesName[k] +
              " " +
              duration(30 * epochs.filter((e) => e.label === k).length),
          )
          .join(" · ")
      : "";
    value.textContent = resting;
    function inspect(t, open = false) {
      const r = shown.find((r) => r.start <= t && t <= r.end);
      const epoch = epochs.find((e) => t >= e.t && t < e.t + 30000);
      value.textContent =
        clock(t) +
        " · " +
        (epoch
          ? stagesName[epoch.label]
          : r
            ? sleepText(r)
            : "No reviewed ECG");
      if (open && r)
        openStrip({
          at: Math.round(t),
          row: r,
          kind: "Sleep review",
          detail: value.textContent,
        });
    }
    const timeAt = (e) =>
      start +
      ((end - start) *
        (e.clientX - chart.getBoundingClientRect().left - left)) /
        span;
    chart.onpointermove = (e) => {
      if (timeAt(e) >= start) inspect(timeAt(e));
    };
    chart.onpointerleave = () => {
      value.textContent = resting;
    };
    chart.onclick = (e) => {
      const t = timeAt(e);
      if (t >= start && t <= end) inspect(t, true);
    };
    let current = epochs.length - 1;
    chart.onkeydown = (e) => {
      if (
        !epochs.length ||
        !["ArrowLeft", "ArrowRight", "Enter"].includes(e.key)
      )
        return;
      e.preventDefault();
      if (e.key !== "Enter")
        current = Math.min(
          epochs.length - 1,
          Math.max(0, current + (e.key === "ArrowRight" ? 1 : -1)),
        );
      inspect(epochs[current].t + 15000, e.key === "Enter");
    };
  }

  function paint() {
    if (!signed || !canvas.clientWidth) return;
    const [start, end] = selectRange();
    sleepPlot(start, end);
    const w = canvas.clientWidth,
      h = canvas.clientHeight,
      d = window.devicePixelRatio || 1;
    canvas.width = w * d;
    canvas.height = h * d;
    const c = canvas.getContext("2d");
    c.scale(d, d);
    const left = w < 550 ? 78 : 96,
      span = w - left - 4,
      x = (t) => left + (span * (t - start)) / Math.max(1, end - start);
    c.font = "11px system-ui";
    c.textBaseline = "middle";
    const bands = [
      ["HR · bpm", 20, 42],
      ["HRV · ms", 75, 40],
      ["RR · ms", 128, 65],
      ["Breaths/min", 205, 32],
      ["Movement", 249, 24],
      ["Position", 285, 16],
      ["Signal mask", 313, 14],
    ];
    for (const [name, top, size] of bands) {
      c.fillStyle = "#466565";
      c.fillText(name, 0, top + size / 2);
      c.fillStyle = "#f0f4f4";
      c.fillRect(left, top, span, size);
    }
    const ticks = w < 550 ? 3 : 6;
    for (let i = 0; i <= ticks; i++) {
      const pos = left + (span * i) / ticks;
      c.fillStyle = "#dce6e5";
      c.fillRect(pos, 16, 1, 316);
      c.fillStyle = "#546e6c";
      c.textAlign = i === 0 ? "left" : i === ticks ? "right" : "center";
      c.fillText(clock(start + ((end - start) * i) / ticks), pos, 346);
    }
    c.textAlign = "left";
    c.save();
    c.beginPath();
    c.rect(left, 0, span, 360);
    c.clip();
    const limits = [
      Math.max(100, ...shown.map((r) => hr(r) || 0)),
      Math.max(60, ...shown.map((r) => r.features?.rmssd || 0)),
      0,
      40,
      150,
    ];
    for (const r of shown) {
      const l = x(r.start),
        wid = Math.max(1, x(r.end) - l),
        f = r.features || {};
      for (const [j, n, color] of [
        [0, hr(r), "#08756c"],
        [1, f.rmssd, "#506ab3"],
        [3, resp(r), "#4586a2"],
        [4, f.move, "#977046"],
      ]) {
        if (!Number.isFinite(n)) continue;
        const [, top, size] = bands[j];
        const tall = Math.max(2, size * Math.min(1, n / limits[j]));
        c.fillStyle = color;
        c.fillRect(l, top + size - tall, wid, tall);
      }
      const hist = r.extra?.density || [];
      for (let i = 0; i < hist.length; i += 2) {
        c.fillStyle =
          "rgba(11,81,100," +
          Math.min(1, 0.22 + Math.sqrt(hist[i + 1]) / 6) +
          ")";
        c.fillRect(l, 191 - hist[i] * 0.9, wid, 2);
      }
      const p = pose(r);
      if (p) {
        c.fillStyle = colors[p === "Side" ? 6 : names.indexOf(p)];
        c.fillRect(l, 285, wid, 16);
      }
      const masked = 1 - valid(r) / Math.max(0.1, (r.end - r.start) / 1000);
      c.fillStyle =
        masked > 0.1 ? "#bc5d34" : masked > 0.02 ? "#dcab5c" : "#83b6ac";
      c.fillRect(l, 313, wid, 14);
      for (const e of r.issues.filter((e) => !e.kind.startsWith("Signal"))) {
        c.fillStyle = "#c05517";
        c.fillRect(x(e.at) - 1, 4, 2, 11);
      }
    }
    c.restore();
    const indexAt = (e) => {
      const t =
        start +
        ((e.clientX - canvas.getBoundingClientRect().left - left) / span) *
          (end - start);
      return shown.findIndex((r) => r.start <= t && r.end >= t);
    };
    const jump = (r) => {
      if (r)
        openStrip(
          early(r)[0]
            ? { ...early(r)[0], row: r }
            : {
                row: r,
                kind: "Recording",
                at: Math.round((r.start + r.end) / 2),
                detail: "Rest and recovery",
              },
        );
    };
    canvas.onpointermove = (e) => read(shown[indexAt(e)]);
    canvas.onclick = (e) => jump(shown[indexAt(e)]);
    canvas.onkeydown = (e) => {
      if (!shown.length) return;
      if (e.key === "Enter") jump(shown[focus]);
      if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
        e.preventDefault();
        focus = Math.max(
          0,
          Math.min(shown.length - 1, focus + (e.key === "ArrowRight" ? 1 : -1)),
        );
        read(shown[focus]);
      }
    };
  }
  function render() {
    if (!signed) return;
    const [start, end] = selectRange();
    const sum = (fn) => shown.reduce((n, r) => n + fn(r), 0);
    const rec = sum((r) => (r.end - r.start) / 1000),
      ok = sum(valid),
      local = shown.filter(partner);
    const epochs = local
      .flatMap((r) => partner(r).sleep || [])
      .filter(([t]) => t >= start && t < end);
    const slept = epochs.filter(([, k]) => k !== "Awake").length;
    const waiting = shown.filter(pending);
    const pendingSec = waiting.reduce(
      (n, r) => n + (Math.min(end, r.end) - Math.max(start, r.start)) / 1000,
      0,
    );
    const good = shown.filter((r) => r.features?.rmssd != null);
    const br = shown.map(resp).filter(Number.isFinite);
    const stats = $("restStats");
    stats.replaceChildren();
    const makeStat = (label, v) => {
      const cell = add(stats, "div", "");
      add(cell, "small", label);
      add(cell, "b", v);
    };
    makeStat(
      "Usable / recorded",
      rec ? duration(ok) + " · " + Math.round((ok / rec) * 100) + "%" : "—",
    );
    makeStat(
      "Quiet HR",
      val(good.length >= 5 ? median(good.map(hr)) : null, " bpm"),
    );
    makeStat(
      "RMSSD",
      val(
        good.length >= 5 ? median(good.map((r) => r.features.rmssd)) : null,
        " ms",
      ),
    );
    const sd = good.map((r) => r.extra?.sd).filter(Number.isFinite);
    makeStat("RR deviation", val(sd.length >= 5 ? median(sd) : null, " ms"));
    makeStat("Breathing", val(br.length >= 5 ? median(br) : null, " /min"));
    $("sleepTotal").textContent = epochs.length
      ? duration(slept * 30) + " est."
      : "—";
    const source = $("restSource");
    source.textContent = !shown.length
      ? "No reviewed ECG"
      : unavailable
        ? "Sleep unavailable"
        : !loaded
          ? "Loading…"
          : (at ? "Analyzed " + clock(at) : "Awaiting analysis") +
            (waiting.length
              ? " · " +
                Math.max(1, Math.round(pendingSec / 60)) +
                " min pending"
              : "");
    source.title = at ? new Date(at).toLocaleString() : "";
    focus = Math.max(0, shown.length - 1);
    read(shown[focus]);
    paint();
    const legend = $("restLegend");
    legend.replaceChildren();
    for (const [name, color] of [
      ...names.concat("Side").map((n, i) => [n, colors[i]]),
    ]) {
      if (
        !shown.some((r) => pose(r) === name) &&
        !epochs.some(([, k]) => k === name)
      )
        continue;
      const tag = add(legend, "span", name);
      tag.style.setProperty("--swatch", color);
    }
    const sleepKey = $("sleepKey");
    sleepKey.replaceChildren();
    if (loaded && !unavailable && shown.length) {
      const tags = [
        ["Unclassified", "#ced9e2"],
        ["No reviewed ECG", "#f0f4f4"],
      ];
      if (waiting.length) tags.unshift(["Pending", waitColor]);
      for (const [title, color] of tags) {
        const tag = add(sleepKey, "span", title);
        tag.style.setProperty("--swatch", color);
      }
    }
    const notes = $("restNotes");
    notes.replaceChildren();
    if (!shown.length) return;
    if (epochs.length) {
      add(notes, "h3", "Sleep model agreement");
      add(
        notes,
        "p",
        stages
          .map(
            (k) =>
              k + " " + duration(epochs.filter(([, v]) => k === v).length * 30),
          )
          .join(" · ") +
          ". Only " +
          duration(epochs.length * 30) +
          " classified. Unclassified periods are not counted as awake. Sleep means the models agreed on sleep without a clear stage.",
      );
    }
    const poses = new Map();
    for (const r of shown) {
      const key = pose(r) || "Unknown";
      if (!poses.has(key)) poses.set(key, [0, 0, 0]);
      const a = poses.get(key);
      a[0] += valid(r);
      a[1] += r.beats || 0;
      a[2] += early(r).length;
    }
    add(notes, "h3", "By estimated position");
    const table = add(notes, "table", "");
    for (const [i, cells] of [
      ["Position", "Usable", "Early flags", "Per 1k beats"],
      ...[...poses]
        .sort((a, b) => b[1][0] - a[1][0])
        .map(([name, [s, n, e]]) => [
          name,
          duration(s),
          String(e),
          n ? ((1000 * e) / n).toFixed(2) : "—",
        ]),
    ].entries()) {
      const tr = add(table, "tr", "");
      for (const v of cells) add(tr, i ? "td" : "th", v);
    }
    add(
      notes,
      "p",
      "Positions use the dominant orientation in each upload. Strap rotation can swap sides. Motion filtering affects counts.",
    );
    const tagged = shown
      .flatMap((r) =>
        r.issues.filter((e) => e.label).map((e) => ({ ...e, row: r })),
      )
      .sort((a, b) => b.at - a.at);
    if (tagged.length) {
      add(notes, "h3", "OpenHolter strips");
      const links = add(notes, "div", "", "monthLinks");
      for (const e of tagged.slice(0, 6)) {
        const btn = add(links, "button", e.kind + " · " + time(e.at));
        btn.onclick = () => openStrip(e);
      }
    }
    const transitions = [];
    for (let i = 1; i < shown.length; i++) {
      const a = shown[i - 1],
        b = shown[i],
        base = a.rates?.at(-1);
      if (!(
        base?.close >= 100 &&
        a.features?.move >= 80 &&
        b.features?.quiet &&
        Math.abs(b.start - a.end) < 2500
      ))
        continue;
      const after = [];
      for (let j = i; j < Math.min(i + 3, shown.length); j++) {
        if (
          !shown[j].features?.quiet ||
          Math.abs(shown[j].start - shown[j - 1].end) > 2500
        )
          break;
        after.push(...(shown[j].rates || []));
      }
      const vals = [60, 120].map(
        (t) =>
          after.find((x) => Math.abs(x.last - base.last - t * 1000) < 5000)
            ?.close,
      );
      if (vals[0]) transitions.push({ a, base, vals });
    }
    if (transitions.length) {
      add(notes, "h3", "After movement · start, 1 min, 2 min");
      const links = add(notes, "div", "", "monthLinks");
      for (const { a, base, vals } of transitions.slice(-8).reverse()) {
        const b = add(
          links,
          "button",
          clock(base.last) +
            " · " +
            [base.close, ...vals].map((x) => x || "—").join(" → ") +
            " bpm",
        );
        b.onclick = () =>
          openStrip({
            row: a,
            kind: "Recording",
            at: base.last,
            detail: "Movement to quiet",
          });
      }
      add(
        notes,
        "p",
        "Estimated from changes in motion. Exercise end times are unknown.",
      );
    }
  }
  async function load() {
    const id = ++version;
    if (!signed) return;
    try {
      const data = await get("view=companion");
      if (!signed || id !== version) return;
      results = data.summary || {};
      at = data.at;
      loaded = true;
      unavailable = false;
    } catch {
      if (!signed || id !== version) return;
      unavailable = true;
      results = {};
    }
    render();
  }
  range.onchange = render;
  window.addEventListener("resize", paint);
  $("restPrint").onclick = () => {
    paint();
    window.print();
  };
  return {
    update(data, open) {
      rows = data.rows;
      now = data.now;
      openStrip = open;
      render();
      load();
    },
    clear() {
      version++;
      rows = [];
      shown = [];
      results = {};
      loaded = unavailable = false;
      at = null;
      canvas.width = 1;
      $("sleepGraph").width = 1;
      for (const id of [
        "sleepReadout",
        "sleepKey",
        "sleepTotal",
        "restStats",
        "restSource",
        "restValue",
        "restNotes",
        "restLegend",
      ])
        $(id).replaceChildren();
    },
  };
}

function calipers() {
  const canvas = $("ecg"),
    btn = $("measure"),
    note = $("measureNote");
  let marks = [],
    active = false;
  function reset() {
    marks = [];
    active = false;
    btn.textContent = "Measure interval";
    note.textContent = "";
    canvas.style.cursor = "";
  }
  btn.onclick = () => {
    if (active) {
      reset();
      draw();
      return;
    }
    active = true;
    btn.textContent = "Clear measurement";
    canvas.style.cursor = "crosshair";
    note.textContent = "Choose two points on the ECG.";
  };
  canvas.addEventListener("click", (e) => {
    if (!active || !points.length) return;
    const rect = canvas.getBoundingClientRect(),
      px = e.clientX - rect.left;
    if (px < 46 || px > rect.width - 8) return;
    const target =
      Number($("pan").value) + width * ((px - 46) / (rect.width - 54) - 0.5);
    let p = points[0];
    for (const q of points)
      if (Math.abs(q[0] - target) < Math.abs(p[0] - target)) p = q;
    if (Math.abs(p[0] - target) > 10) {
      note.textContent = "No ECG sample here.";
      return;
    }
    if (marks.length === 2) marks = [];
    marks.push(p);
    if (marks.length === 1) note.textContent = "Choose the second point.";
    else {
      const [a, b] = marks.slice().sort((a, b) => a[0] - b[0]);
      const gap = points.some(
        (q, i) =>
          i > 0 && q[0] > a[0] && q[0] <= b[0] && q[0] - points[i - 1][0] > 12,
      );
      note.textContent = gap
        ? "Recording gap between points."
        : Math.round(b[0] - a[0]) +
          " ms · " +
          Math.round(b[1] - a[1]) +
          " µV change";
    }
    draw();
  });
  return {
    reset,
    paint() {
      const w = canvas.clientWidth,
        d = window.devicePixelRatio || 1;
      const c = canvas.getContext("2d");
      c.save();
      c.setTransform(d, 0, 0, d, 0, 0);
      c.fillStyle = "#a74118";
      for (const [at] of marks) {
        const x = 46 + (w - 54) * (0.5 + (at - Number($("pan").value)) / width);
        if (x >= 46 && x <= w - 8)
          c.fillRect(x, 13, 1.5, canvas.clientHeight - 36);
      }
      c.restore();
    },
  };
}
function circadian(data) {
  const chart = $("clockChart"),
    note = $("clockNote");
  const metric = $("clockMetric");
  const hours = Array.from({ length: 24 }, () => []);
  const included = new Set(calendarDays(data).map((d) => d.key));
  for (const [ms, s] of data.hours) {
    const t = new Date(ms);
    if (included.has(t.toDateString())) hours[t.getHours()].push(s);
  }
  function render() {
    chart.replaceChildren();
    const key = metric.value;
    const details = hours.map((parts) => {
      const sum = (k) => parts.reduce((n, p) => n + (p[k] || 0), 0);
      const vals = parts
        .map((p) => p[key])
        .filter(Number.isFinite)
        .sort((a, b) => a - b);
      const n = vals.length;
      const v =
        key === "early"
          ? sum("beats")
            ? (1000 * sum("early")) / sum("beats")
            : null
          : n && sum(key + "N") >= 5
            ? (vals[(n - 1) >> 1] + vals[n >> 1]) / 2
            : null;
      return {
        v,
        flags: sum("early"),
        minutes: Math.round(sum("usable") / 60),
      };
    });
    const max = Math.max(...details.map((d) => d.v ?? 0), 1);
    const describe = (i) => {
      const d = details[i];
      return (
        String(i).padStart(2, "0") +
        "–" +
        String((i + 1) % 24).padStart(2, "0") +
        " h · " +
        (d.v == null
          ? "—"
          : key === "early"
            ? d.v.toFixed(2) + " flags per 1k beats"
            : Math.round(d.v) + (key === "bpm" ? " bpm" : " ms")) +
        " · " +
        d.minutes +
        " min usable · " +
        d.flags +
        " flags"
      );
    };
    const peak = details.findIndex(
      (d) => d.v === Math.max(...details.map((p) => p.v ?? -1)),
    );
    note.textContent = peak < 0 ? "No qualifying values yet." : describe(peak);
    details.forEach(({ v }, i) => {
      const b = document.createElement("button");
      b.setAttribute("aria-label", describe(i));
      b.onclick =
        b.onpointerenter =
        b.onfocus =
          () => (note.textContent = describe(i));
      const bar = document.createElement("span");
      bar.style.height = (v == null ? 0 : (100 * v) / max) + "%";
      bar.style.background =
        v == null
          ? "#c1d4d3"
          : key === "early"
            ? "#c76625"
            : key === "bpm"
              ? "#08756c"
              : "#53649b";
      b.append(bar);
      if (i % 4 === 0 || i === 23) {
        const label = document.createElement("small");
        label.textContent = String(i).padStart(2, "0");
        b.append(label);
      }
      chart.append(b);
    });
  }
  metric.onchange = render;
  render();
}
