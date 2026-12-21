const $ = (id) => document.getElementById(id),
  day = 86400000;
let rows = [],
  latestEnd = null,
  issues = [],
  now = Date.now(),
  selected = null,
  points = [],
  motion = [],
  width = 10000,
  seq = 0,
  busy = false,
  signed = false;
const time = (ms) =>
  new Date(ms).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
const color = (e) => (e.kind.startsWith("Signal") ? "#4869bf" : "#cd590e");
const run =
  (f) =>
  async (...args) => {
    try {
      $("message").textContent = "";
      await f(...args);
    } catch (e) {
      $("message").textContent = e.message;
    }
  };
async function get(q) {
  const r = await fetch("/api/data?" + q, {
    cache: "no-store",
    headers: { Authorization: "Bearer " + (await h10Auth.token()) },
  });
  if ([401, 403].includes(r.status)) {
    await h10Auth.logout();
    throw Error("Use the authorized Google account.");
  }
  if (!r.ok) throw Error("Review unavailable. Retrying shortly.");
  return r.json();
}
function surface(id) {
  const c = $(id),
    w = c.clientWidth,
    h = c.clientHeight,
    d = devicePixelRatio || 1;
  c.width = w * d;
  c.height = h * d;
  const ctx = c.getContext("2d");
  ctx.scale(d, d);
  ctx.font = "11px system-ui";
  return { ctx, w, h };
}
function timeline() {
  if (!$("monthView").hidden) return;
  renderRate(
    rows,
    now,
    selected,
    run((e) => choose(e, true)),
  );

  const { ctx: c, w, h } = surface("timeline"),
    x = (n) => w * (1 + (n - now) / day);
  c.fillStyle = "#e6ecec";
  c.fillRect(0, 38, w, 20);
  for (let j = 0; j <= 24; j++) {
    const l = (j * w) / 24;
    c.fillStyle = "#c8d6d6";
    c.fillRect(l, 38, 1, 28);
    if (j % (w < 550 ? 6 : 3) === 0) {
      c.textAlign = j === 24 ? "right" : j ? "center" : "left";
      c.fillStyle = "#587070";
      c.fillText(
        j === 24
          ? "Now"
          : new Date(now - (24 - j) * 3600000).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            }),
        l,
        84,
      );
    }
  }
  c.fillStyle = "#0c8375";
  for (const r of rows)
    c.fillRect(x(r.start), 38, Math.max(1, x(r.end) - x(r.start)), 20);
  if (latestEnd && latestEnd > (rows[0]?.end || 0)) {
    // Only the latest upload timestamp is known. Never bridge an unknown gap.
    const edge = Math.max(0, Math.min(w - 3, x(latestEnd)));
    c.fillStyle = "#985713";
    c.fillRect(edge, 36, 3, 26);
    c.textAlign = edge > w / 2 ? "right" : "left";
    c.fillText("Pending", edge > w / 2 ? edge - 3 : edge + 5, 30);
  }
  for (const e of issues) {
    const l = Math.min(w - 5, Math.max(5, x(e.at))),
      y = e.kind.startsWith("Signal") ? 32 : 15;
    c.fillStyle = color(e);
    c.fillRect(l - 1, y, 2, 41 - y);
    c.beginPath();
    c.arc(l, y, 4, 0, 7);
    c.fill();
  }
  if (selected) {
    c.fillStyle = "#183638";
    c.fillRect(Math.min(w - 2, x(selected.at)), 39, 2, 27);
  }
}
function hit(e) {
  const b = $("timeline").getBoundingClientRect(),
    at = now - day * (1 - (e.clientX - b.left) / b.width);
  const near = issues.reduce(
    (a, x) => (Math.abs(at - x.at) < Math.abs(at - a.at) ? x : a),
    { at: Infinity },
  );
  if (Math.abs(at - near.at) < (day * 9) / b.width && e.clientY - b.top < 39)
    return near;
  const row = rows.find((r) => r.start <= at && r.end >= at);
  return row ? { row, at, kind: "Recording", detail: "Raw ECG" } : null;
}
$("timeline").onpointermove = (e) => {
  const x = hit(e);
  $("hint").textContent = x
    ? time(x.at) + " · " + x.kind
    : "No reviewed recording at this time";
};
$("timeline").onpointerleave = () => {
  $("hint").textContent = "";
};
$("timeline").onclick = run(async (e) => {
  const x = hit(e);
  if (x) await choose(x, true);
});
function list() {
  $("count").textContent = issues.length;
  const box = $("issues"),
    left = box.scrollLeft,
    top = box.scrollTop;
  box.replaceChildren();
  for (const e of issues) {
    const b = document.createElement("button"),
      s = document.createElement("small");
    b.className = e.kind.startsWith("Signal") ? "blue" : "amber";
    b.classList.toggle("selected", e.at === selected?.at);
    b.textContent = e.kind;
    s.textContent = time(e.at) + (e.group ? " · Shape " + e.group : "");
    b.append(s);
    b.onclick = run(() => choose(e, true));
    box.append(b);
  }
  if (!issues.length)
    box.textContent = rows.length
      ? rows.some((r) => r.beats)
        ? "No flags in assessed ECG."
        : "No beats assessed yet. OpenHolter requires over two minutes of continuous ECG and a usable signal."
      : "No reviewed recordings yet. New uploads are reviewed every 5 minutes.";
  box.scrollLeft = left;
  box.scrollTop = top;
}
const parse = (d, k) =>
  (d[k] || "")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((s) => s.split(";"));
async function choose(e, scroll = false) {
  measure.reset();
  renderShape(e);
  $("resume").hidden = e.archive || e.kind === "Latest strip";
  const n = ++seq;
  selected = e;
  timeline();
  list();
  $("detail").hidden = false;
  $("title").textContent = e.kind;
  $("reason").textContent = "Loading strip…";
  points = [];
  motion = [];
  $("ecg").width = 1;
  $("acc").width = 1;
  const around = e.archive
    ? [e.row]
    : rows.filter((r) => r.end >= e.at - 16000 && r.start <= e.at + 16000);
  const data = await Promise.all(
    around.reverse().map((r) => get("id=" + encodeURIComponent(r.id))),
  );
  if (!signed || n !== seq) return;
  for (const d of data) {
    const ecg = parse(d, "ECG"),
      base = Number(ecg.at(-1)[1]);
    for (const r of ecg) points.push([d.end + (r[1] - base) / 1e6, +r[3]]);
    for (const r of parse(d, "ACC")) {
      const ms = Number(r[1]) - base;
      motion.push([
        Math.abs(ms) < 150e9
          ? d.end + ms / 1e6
          : d.end + Date.parse(r[0]) - Date.parse(ecg.at(-1)[0]),
        ...r.slice(2, 5).map((x) => Number(x) / 1000),
      ]);
    }
  }
  $("reason").textContent = time(e.at) + " · " + e.detail;
  const pan = $("pan");
  pan.min = points[0][0];
  pan.max = points.at(-1)[0];
  pan.value = e.at;

  draw();
  if (scroll)
    $("detail").scrollIntoView({ behavior: "smooth", block: "nearest" });
}
function plot(id, data, colors, unit) {
  const { ctx: c, w, h } = surface(id),
    a = Number($("pan").value) - width / 2,
    b = a + width,
    x = (s) => 46 + ((w - 54) * (s - a)) / width;
  const slice = data.filter((p) => p[0] >= a && p[0] <= b),
    lim =
      Math.max(
        id === "ecg" ? 500 : 1.5,
        ...slice.flatMap((p) => p.slice(1).map(Math.abs)),
      ) * 1.08;
  const y = (v) => 18 + ((lim - v) * (h - 46)) / (2 * lim);
  c.fillStyle = "#526763";
  c.fillText(unit, 0, 12);
  for (let j = -1; j <= 1; j++) {
    c.fillStyle = "#526763";
    c.fillText((j * lim).toFixed(id === "ecg" ? 0 : 1), 0, y(j * lim) + 4);
    c.fillStyle = "#dbe6e5";
    c.fillRect(46, y(j * lim), w - 54, 1);
  }
  for (let i = 0; i <= 10; i++) {
    const s = a + (width * i) / 10;
    c.fillStyle = "#e6eeee";
    c.fillRect(x(s), 16, 1, h - 40);
    if (i === 0 || i === 5 || i === 10) {
      c.textAlign = i === 0 ? "left" : i === 5 ? "center" : "right";
      c.fillStyle = "#4f6768";
      c.fillText(time(s), x(s), h - 5);
    }
  }
  c.textAlign = "left";
  if (
    selected.kind !== "Latest strip" &&
    selected.kind !== "Recording" &&
    selected.at >= a &&
    selected.at <= b
  ) {
    c.fillStyle = color(selected) + "24";
    c.fillRect(x(selected.at) - 7, 12, 14, h - 34);
  }
  if (!slice.length) {
    c.fillStyle = "#526763";
    c.fillText("No samples", 55, 38);
    return;
  }
  colors.forEach((col, k) => {
    c.beginPath();
    c.strokeStyle = col;
    c.lineWidth = 1.4;
    slice.forEach((p, i) => {
      if (!i || p[0] - slice[i - 1][0] > (id === "ecg" ? 12 : 65))
        c.moveTo(x(p[0]), y(p[k + 1]));
      else c.lineTo(x(p[0]), y(p[k + 1]));
    });
    c.stroke();
  });
}
function draw() {
  if (!points.length) return;
  plot("ecg", points, ["#006c60"], "µV");
  measure.paint();
  plot("acc", motion, ["#1769ba", "#ae4076", "#16856d"], "g");
}

$("pan").oninput = () => {
  if (selected?.kind === "Latest strip") {
    $("resume").hidden = false;
    selected.kind = "Recording";
    $("title").textContent = "Recording";
  }
  draw();
};
for (const b of document.querySelectorAll("[data-sec]"))
  b.onclick = () => {
    width = Number(b.dataset.sec) * 1000;
    for (const el of b.parentElement.children)
      el.classList.toggle("active", b === el);
    draw();
  };
function status() {
  if (!signed) return;
  const age = latestEnd
    ? Math.round((Date.now() - latestEnd) / 1000)
    : Infinity;
  $("status").textContent =
    age === Infinity
      ? ""
      : age > 150
        ? "Last upload " + Math.floor(age / 60) + " min ago"
        : "Synced " + Math.max(0, age) + "s ago";
}
const measure = calipers();
const restView = setupRest();
const monthView = setupMonth();
async function refresh() {
  if (signed && monthView.active()) return monthView.update();

  if (!signed || busy) return;
  busy = true;
  try {
    const d = await get("view=day");
    if (monthView.active()) return;
    if (!signed) return;
    now = d.now;
    rows = d.rows;
    latestEnd = d.latestEnd;
    issues = rows
      .flatMap((row) => row.issues.map((e) => ({ ...e, row })))
      .sort((a, b) => b.at - a.at);
    restView.update(
      d,
      run((e) => choose(e, true)),
    );
    const c = d.report?.current;
    $("priority").textContent = c?.beats
      ? [
          c.early + " early " + (c.early === 1 ? "flag" : "flags"),
          c.pairs + " " + (c.pairs === 1 ? "pair" : "pairs"),
          c.runs + " " + (c.runs === 1 ? "sequence" : "sequences"),
        ].join(" · ")
      : "No assessed beats";
    renderReport(
      d,
      issues,
      run((e) => choose(e, true)),
    );
    if (selected?.shape) {
      const active = issues.find(
        (x) => x.at === selected.at && x.kind === selected.kind,
      );
      if (active) {
        selected = active;
        renderShape(active);
      }
    }
    const current = rows[0];
    $("health").textContent = "";
    if (current) {
      const hz = (
        (1000 * (current.ecg - 1)) /
        (current.end - current.start)
      ).toFixed(1);
      $("health").textContent =
        "Latest reviewed upload · " +
        current.ecg +
        " ECG samples at " +
        hz +
        " Hz · " +
        current.hr +
        " HR readings · " +
        current.rr +
        " RR intervals · " +
        current.acc +
        " motion samples.";
      if (!current.acc || !current.hr || !current.rr)
        $("message").textContent =
          "Some sensor streams are missing. Review may be incomplete.";
    }
    const mins = Math.round(
      rows.reduce(
        (n, r) => n + Math.min(r.ecg / 130, (r.end - r.start) / 1000),
        0,
      ) / 60,
    );
    $("coverage").textContent = current
      ? Math.floor(mins / 60) +
        "h " +
        (mins % 60) +
        "m · Reviewed through " +
        time(current.end)
      : "No reviewed ECG";
    if (latestEnd && (!current || latestEnd > current.end))
      $("coverage").textContent += " · Review pending";
    status();
    timeline();
    list();
    if (selected && !selected.archive && selected.at < now - day) {
      selected = null;
      $("detail").hidden = true;
    }
    if (
      rows.length &&
      (!selected ||
        (selected.kind === "Latest strip" &&
          (selected.row.id !== rows[0].id || !points.length)))
    )
      await choose({
        row: rows[0],
        at: rows[0].end - 5000,
        kind: "Latest strip",
        detail: "Raw ECG",
      });
  } finally {
    busy = false;
  }
}
$("google").onclick = run(() => h10Auth.login());
$("exit").onclick = run(async () => {
  await h10Auth.logout();
  location.reload();
});
const syncFull = fullReview(h10Auth);
h10Auth.observe(
  run(async (user) => {
    signed = !!user;
    $("login").hidden = signed;
    $("dashboard").hidden = $("exit").hidden = !signed;
    syncFull(signed);
    if (signed) await refresh();
    else {
      restView.clear();
      monthView.clear();
      document.getElementById("reportBody").replaceChildren();
      document.getElementById("shape").replaceChildren();
      seq++;
      points = [];
      motion = [];
      rows = [];
      issues = [];
      selected = null;
      $("detail").hidden = true;
      $("issues").replaceChildren();
      $("status").textContent =
        $("priority").textContent =
        $("coverage").textContent =
          "";
    }
  }),
);
window.onresize = () => {
  if (signed) {
    timeline();
    draw();
  }
};
$("resume").onclick = run(async () => {
  if (rows.length)
    await choose({
      row: rows[0],
      at: rows[0].end - 5000,
      kind: "Latest strip",
      detail: "Raw ECG",
    });
});
document.onvisibilitychange = () => {
  if (!document.hidden) run(refresh)();
};
const refreshMs = 60_000;
setInterval(run(refresh), refreshMs);
setInterval(status, 5000);
