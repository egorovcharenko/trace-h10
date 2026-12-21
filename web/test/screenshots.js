// Offline UI test. No persistent browser profile, credentials or real samples.
import { chromium } from "playwright";
import { report } from "../report.js";
import assert from "node:assert/strict";
const browser = await chromium.launch();
const now = Date.UTC(2026, 0, 1, 18),
  minute = 60000;
const events = [
  [48, "Early beat · VES", "510 → 1020 ms · OpenHolter"],
  [265, "Signal disturbance", "Motion nearby"],
  [562, "Shape only · VES", "OpenHolter · unusual shape"],
  [942, "Signal gap", "2.1 s between samples"],
];
function demoRates(i) {
  const last = now - i * minute - 1000,
    first = last - 58000;
  const rate = (t) =>
    Math.round(
      69 +
        6 * Math.sin(t / 55) +
        4 * Math.sin(t / 6) +
        48 * Math.exp(-(((t - 270) / 25) ** 2)) +
        24 * Math.exp(-(((t - 560) / 18) ** 2)),
    );
  const open = rate(i + 1),
    close = rate(i);
  return [
    {
      k: Math.floor(first / 300000) * 300000,
      first,
      last,
      open,
      close,
      low: Math.min(open, close) - 1 - (i % 3),
      high: Math.max(open, close) + 2 + (i % 4),
      peak: first + 30000,
    },
  ];
}
const rows = Array.from({ length: 1440 }, (_, i) => ({
  id: String(i),
  start: now - (i + 1) * minute,
  end: now - i * minute,
  hr: 60,
  beats: 75,
  features: {
    move: i % 3 ? 10 : 70,
    quiet: !!(i % 3),
    usable: 60,
    assessed: 60,
    compared: 73,
    bpm: demoRates(i)[0].open,
    rmssd: 40 + (i % 13),
  },
  extra: {
    density: [
      Math.round(2400 / demoRates(i)[0].open) - 11,
      3,
      Math.round(2400 / demoRates(i)[0].open) - 10,
      42,
      Math.round(2400 / demoRates(i)[0].open) - 9,
      7,
    ],
    sd: 47,
  },
  rates: demoRates(i),
  rr: 80,
  ecg: 7800,
  acc: 1500,
  issues: events
    .filter(([m]) => m === i)
    .map(([, kind, detail]) => ({
      kind,
      ...(/^(Early|Shape)/.test(kind)
        ? { label: "VES", premature: kind.startsWith("Early") }
        : {}),
      detail,
      at: now - (i + 0.5) * minute,
    })),
})).filter((r, i) => i < 100 || (i > 210 && i < 680) || (i > 900 && i < 1150));
const wave = (w) =>
  Array.from({ length: 25 }, (_, j) =>
    Math.round(
      70 * Math.exp(-(((j - 12) / w) ** 2)) -
        24 * Math.exp(-(((j - 16) / 2) ** 2)),
    ),
  );
Object.assign(rows[48].issues[0], { reference: wave(1.5), shape: wave(3) });
const demo = report(rows, {}, now);
function synthetic(i) {
  const end = now - i * minute,
    start = end - minute;
  const stamp = (t) => new Date(start + t * 1000).toISOString().slice(0, -1);
  let ECG = "",
    ACC = "";
  const pulse = (x, c, w) => Math.exp(-1 * ((x - c) / w) ** 2);
  for (let j = 0; j < 7800; j++) {
    const t = j / 130,
      z = t - 30;
    let x = z - 0.8 * Math.round(z / 0.8);
    if (i === 48 && z > -0.7 && z < 0.68) x = z;
    if (i === 48 && z > -0.98 && z < -0.25) x = z + 0.51;
    if (i === 48 && z >= -0.25 && z < 0.68) x = z;
    if (i === 48 && z >= 0.68)
      x = z - 1.02 - 0.8 * Math.round((z - 1.02) / 0.8);
    const s = i === 48 && Math.abs(z) < 0.32 ? 2.3 : 1;
    let value =
      55 * Math.sin(t * 3) +
      8 * Math.sin(t * 59) +
      90 * pulse(x, -0.155, 0.035) +
      1060 * pulse(x, 0, 0.013 * s) -
      395 * pulse(x, 0.032 * s, 0.016 * s) -
      115 * pulse(x, -0.03, 0.014) +
      230 * pulse(x, 0.214, 0.068);
    if (i === 265)
      value +=
        6200 * pulse(x, 0, 0.018) * pulse(z, 0, 0.11) -
        1400 * pulse(z, 0.047, 0.034);
    if (i !== 942 || Math.abs(z) > 1.05)
      ECG +=
        [
          stamp(t),
          Math.round((start + t * 1000) * 1e6),
          j,
          Math.round(value),
        ].join(";") + "\n";
  }
  for (let j = 0; j < 1500; j++) {
    const t = j / 25,
      amplitude = i === 265 ? 840 * pulse(t, 30, 0.32) : 0;
    ACC +=
      [
        stamp(t),
        Math.round((start + t * 1000) * 1e6),
        ...[-850, 250, -160].map((x, k) =>
          Math.round(
            x +
              Math.sin(t * 4 + k) * 17 +
              amplitude * Math.sin((t - 30) * 23 + k),
          ),
        ),
      ].join(";") + "\n";
  }
  return { end, ECG, ACC };
}
try {
  const page = await browser.newPage({
    viewport: { width: 1220, height: 850 },
    timezoneId: "UTC",
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.clock.setFixedTime(now + 24000);
  const summary = Object.fromEntries(
    rows.map((r) => {
      const i = +r.id,
        asleep = i > 280 && i < 630;
      return [
        r.id,
        {
          flags: i === 48 || i === 230 ? [r.end - 30000] : [],
          positions: Array.from({ length: 6 }, (_, j) =>
            j === (asleep ? Math.floor(i / 70) % 3 : 4) ? 60 : 0,
          ),
          breathing: asleep ? 14 + Math.round(2 * Math.sin(i / 17)) : null,
          sleep: [
            [r.start, asleep ? (i % 100 < 20 ? "REM" : "NREM") : "Awake"],
            [
              r.start + 30000,
              asleep ? (i % 100 < 20 ? "REM" : "NREM") : "Awake",
            ],
          ],
        },
      ];
    }),
  );
  // Simulate both pending and processed-but-unclassified minutes.
  for (let i = 0; i < 30; i++) delete summary[String(i)];
  summary["30"] = { skipped: true };
  let latestEnd = now;
  const hours = Array.from({ length: 30 }, (_, i) => {
    const t = now - (29 - i) * 86400000 - 3600000,
      n = Math.round(69 + 8 * Math.sin(i) + 3 * Math.cos(i * 4)),
      early = i % 4 === 1 || i === 29 ? 1 : 0;
    return [
      t,
      {
        beats: 2000,
        early,
        ves: early,
        assessed: 3600,
        runs: 0,
        pairs: 0,
        usable: 1500 + i * 50,
        bpm: n,
        bpmN: 10,
        rmssdN: i === 28 ? 0 : 10,
        rmssd: 38 + (i % 12),
        candle: [
          n,
          n + Math.round(Math.sin(i * 2) * 14),
          n - 16,
          n + 25 + (i % 5) * 7,
        ],
        links: early
          ? [[t + 690000, String((29 - i) * 1440 + 48), "Early beat · VES"]]
          : [],
      },
    ];
  }).filter((_, i) => i !== 2 && i !== 16);

  let manualRuns = 0;
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== "https://demo.invalid") return route.abort();
    const p = url.pathname;
    if (p === "/api/data" && url.searchParams.get("view") === "full")
      return route.fulfill({
        json: route.request().method() === "POST" ? { ticket: "demo" } : {},
      });
    if (p === "/api/full") {
      assert.equal(route.request().headers().authorization, "Bearer demo");
      manualRuns++;
      if (manualRuns === 1)
        return route.fulfill({ json: { state: "running", done: 1, total: 2 } });
      if (manualRuns > 2) return route.fulfill({ status: 503, json: {} });
      return route.fulfill({
        json: {
          state: "complete",
          report: {
            at: now,
            first: now - minute,
            last: now,
            uploads: 2,
            assessed: 60,
            beats: 70,
            early: 1,
            shapeOnly: 0,
            pairs: 0,
            runs: 0,
            ves: 1,
            sves: 0,
            unknown: 0,
            links: [
              [
                now - 48.5 * minute,
                "48",
                "Early beat · VES",
                "Manual test strip",
              ],
            ],
          },
        },
      });
    }
    if (p === "/api/data")
      return route.fulfill({
        json: url.searchParams.has("id")
          ? synthetic(+url.searchParams.get("id"))
          : url.searchParams.get("view") === "companion"
            ? { now, at: now, summary }
            : url.searchParams.get("view") === "month"
              ? { now, hours }
              : { now, rows, latestEnd, report: demo },
      });
    if (p === "/login.js")
      return route.fulfill({
        contentType: "application/javascript",
        body: "window.h10Auth={token:()=>'',observe:f=>f(true)}",
      });
    if (
      ![
        "/",
        "/full.js",
        "/candles.js",
        "/rest.js",
        "/month.js",
        "/insights.js",
        "/ecg.js",
        "/ecg.css",
      ].includes(p)
    )
      return route.abort();
    return route.fulfill({
      path: "public/" + (p === "/" ? "index.html" : p.slice(1)),
    });
  });
  await page.goto("https://demo.invalid/");
  await page
    .locator("#issues")
    .getByText("Early beat · VES", { exact: false })
    .first()
    .click();
  await page.getByText(/510 →/).waitFor();
  await page.evaluate(() => {
    const label = document.createElement("span");
    label.textContent = "SYNTHETIC DEMO";
    label.style.cssText =
      "font-weight:650;color:#805327;background:#fff0cf;padding:6px 10px;border-radius:6px;font-size:11px";
    document.querySelector("#legend").append(label);
    document.querySelector("#monthView h2").after(label.cloneNode(true));
  });
  await page.locator("#sleepKey").getByText("Pending").waitFor();
  const verifyHeight = async () => {
    const y = await page
      .locator("#ecg")
      .evaluate((c) => c.getBoundingClientRect().top + scrollY);
    console.log("ECG top", y);
    assert.ok(y < 735);
  };
  await verifyHeight();
  await page.screenshot({ path: "../docs/overview.png", fullPage: true });
  await page.locator("#reportTitle").click();
  await page.locator("#shape svg").waitFor();
  await page.getByRole("cell", { name: /Quiet HRV/ }).waitFor();
  await page.screenshot({ path: "../docs/report.png", fullPage: true });
  await page.getByRole("button", { name: /Shape 1 · 1/ }).click();
  await page.getByText(/510 →/).waitFor();
  await page.locator("#reportTitle").click();
  await page.getByRole("button", { name: /Signal disturbance/ }).click();
  await page.getByRole("button", { name: "5s" }).click();
  await page
    .getByText(/motion nearby/i)
    .first()
    .waitFor();
  assert.ok(await page.locator("#acc").isVisible());
  await page.screenshot({ path: "../docs/motion.png", fullPage: true });
  await page.locator("#rates").press("ArrowLeft");
  await page.locator("#rates").press("Enter");
  await page
    .getByRole("heading", { name: "Heart rate", exact: true })
    .waitFor();
  await page.locator("#reason").filter({ hasText: /Peak / }).waitFor();
  assert.ok(await page.locator("#restChart").isVisible());
  await page.locator("#moreRest summary").click();
  await page.getByText(/OpenHolter strips/).waitFor();
  await page.getByText(/Sleep model agreement/).waitFor();
  await page.locator("#sleepKey").getByText("Pending").waitFor();
  assert.match(await page.locator("#restSource").innerText(), /30 min pending/);
  assert.equal(
    await page
      .locator(
        "details #sleepGraph, details #restChart, details #acc, details #clockChart",
      )
      .count(),
    0,
  );
  assert.ok(
    await page.locator("#sleepGraph").evaluate((el) => {
      const rgb = el
        .getContext("2d")
        .getImageData(
          0,
          6 * devicePixelRatio,
          el.width,
          16 * devicePixelRatio,
        ).data;
      return rgb.some(
        (v, i) =>
          i % 4 === 0 && v === 246 && rgb[i + 1] === 202 && rgb[i + 2] === 118,
      );
    }),
  );
  assert.ok(
    await page.locator("#sleepGraph").evaluate((el) => {
      const ctx = el.getContext("2d");
      const has = (y, r, g, b) =>
        ctx
          .getImageData(0, y * devicePixelRatio, el.width, 1)
          .data.some(
            (v, i, a) =>
              i % 4 === 0 && v === r && a[i + 1] === g && a[i + 2] === b,
          );
      return (
        has(13, 191, 101, 12) && has(36, 135, 80, 183) && has(59, 21, 89, 160)
      );
    }),
  );
  await page.locator("#sleepGraph").press("ArrowLeft");
  await page.locator("#sleepGraph").press("Enter");
  await page.getByRole("heading", { name: "Sleep review" }).waitFor();
  await page.locator("#rest").screenshot({ path: "../docs/rest.png" });
  await page.locator("#restRange").selectOption("night");
  await page.locator("#restRange").selectOption("day");
  await page.locator("#restChart").press("ArrowLeft");
  await page.locator("#restChart").press("Enter");
  await page
    .locator("#reason")
    .filter({ hasText: /Rest and recovery/ })
    .waitFor();
  await page.locator("#restNotes button").first().click();
  await page.locator("#reason").filter({ hasText: /510 →/ }).waitFor();
  await page.emulateMedia({ media: "print" });
  assert.ok(await page.locator("#restChart").isVisible());
  assert.ok(await page.locator("#list").isHidden());
  await page.emulateMedia({ media: "screen" });
  assert.ok(await page.locator("#restChart").isVisible());
  await page.locator("#measure").click();
  for (const x of [170, 230])
    await page.locator("#ecg").click({ position: { x, y: 94 } });
  assert.match(await page.locator("#measureNote").innerText(), /ms ·/);
  await page.locator("#measure").click();
  await page.locator("#monthButton").click();
  await page.getByText(/28 of 30 days/).waitFor();
  assert.ok(await page.locator("#clockChart").isVisible());
  await page.locator("#clockMetric").selectOption("early");
  await page.locator("#clockChart button").nth(17).click();
  assert.match(await page.locator("#clockNote").innerText(), /flags per 1k/);
  assert.ok(await page.locator("#clockChart").isVisible());
  const dates = page.locator(".monthDay");
  assert.equal(await dates.count(), 30);
  const counts = page.locator(".linkedGrid.count button"),
    hrv = page.locator(".linkedGrid.hrv button");
  assert.equal(await counts.count(), 30);
  assert.equal(await hrv.count(), 30);
  assert.equal(await counts.nth(29).innerText(), "1");
  assert.equal(await counts.nth(0).innerText(), "0");
  assert.equal(await hrv.nth(29).innerText(), "43");
  assert.equal(await hrv.nth(28).locator(".emptyDay").count(), 1);
  await hrv.nth(1).hover();
  assert.match(
    await page.locator("#trendReadout").innerText(),
    /1 early flag · HRV 39 ms/,
  );
  await counts.nth(1).click();
  assert.equal(await dates.nth(1).getAttribute("aria-pressed"), "true");
  await dates.nth(2).click();
  await page.getByText("No reviewed recordings on this date.").waitFor();
  assert.equal(await page.locator("#dayRows tr").count(), 28);
  assert.equal(
    await page.locator("#monthSummary strong").first().innerText(),
    "8",
  );
  assert.equal(
    await page.locator("#monthSummary strong").nth(1).innerText(),
    "0.014%",
  );
  await page.locator("#dayTable summary").click();
  assert.match(await page.locator("#dayRows tr").nth(1).innerText(), /—/);
  await page.locator("#dayRows button").nth(4).click();
  await page.locator("#dayTable summary").click();
  assert.equal(await dates.nth(25).getAttribute("aria-pressed"), "true");
  await page.locator("#monthMetric").selectOption("count");
  assert.match(
    await page.locator("#monthNote").innerText(),
    /per recorded day/,
  );
  await page.locator("#monthMetric").selectOption("hr");
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.screenshot({ path: "../docs/month.png", fullPage: true });
  await page.locator("#monthDay .monthLinks button").first().click();
  await page
    .locator("#reason")
    .filter({ hasText: /Single upload/ })
    .waitFor();
  await page.getByRole("button", { name: "30s" }).click();
  assert.equal(await page.locator("#resume").isVisible(), false);
  for (const value of ["rate", "hrv", "coverage", "hr"])
    await page.locator("#monthMetric").selectOption(value);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await hrv.nth(29).click();
  assert.match(
    await page.locator("#trendReadout").innerText(),
    /1 early flag · HRV 43 ms/,
  );
  await page.locator("#dayButton").click();
  assert.ok(await page.locator("#dayTable").isHidden());
  await page.getByRole("heading", { name: "Latest strip" }).waitFor();
  await verifyHeight();
  await page.locator("#rates").press("ArrowLeft");
  await page.locator("#rates").press("Enter");
  await page
    .getByRole("heading", { name: "Heart rate", exact: true })
    .waitFor();
  await page.locator("#reportTitle").click();
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.getByRole("button", { name: "Back to latest" }).click();
  await page.getByRole("heading", { name: "Latest strip" }).waitFor();
  await page.getByText(/Reviewed through/).waitFor();
  assert.doesNotMatch(
    await page.locator("#coverage").innerText(),
    /Review pending/,
  );
  assert.ok(await page.locator("#restChart").isVisible());
  await page.getByText(/OpenHolter strips/).waitFor();
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  latestEnd += 15000;
  await page.reload();
  await page.getByText(/Review pending/).waitFor();
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.locator("#fullButton").evaluate((b) => {
    b.click();
    b.click();
  });
  await page.getByText(/Analysis complete/).waitFor();
  assert.equal(manualRuns, 2);
  await page.locator("#fullBody button").first().click();
  await page
    .locator("#reason")
    .filter({ hasText: "Manual test strip" })
    .waitFor();
  await page.locator("#fullButton").click();
  await page.getByText(/Previous results are safe/).waitFor();
  assert.ok(await page.locator("#fullBody button").first().isVisible());
  assert.deepEqual(errors, []);
  console.log("Synthetic dashboard, zoom, motion and mobile layout passed");
} finally {
  await browser.close();
}
