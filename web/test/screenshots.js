// Offline UI test. No persistent browser profile, credentials or real samples.
import { chromium } from "playwright";
import fs from "node:fs";
import assert from "node:assert/strict";
const browser = await chromium.launch();
const now = Date.UTC(2026, 0, 1, 18),
  minute = 60000;
const events = [
  [48, "Early beat to review", "510 → 1020 ms · ECG and strap timing agree"],
  [265, "Signal disturbance", "Motion nearby"],
  [562, "Abrupt rate change", "4 short intervals · strap timing agrees"],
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
  rates: demoRates(i),
  rr: 80,
  ecg: 7800,
  acc: 1500,
  issues: events
    .filter(([m]) => m === i)
    .map(([, kind, detail]) => ({
      kind,
      detail,
      at: now - (i + 0.5) * minute,
    })),
})).filter((r, i) => i < 100 || (i > 210 && i < 680) || (i > 900 && i < 1150));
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
  let latestEnd = now;
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== "https://demo.invalid") return route.abort();
    const p = url.pathname;
    if (p === "/api/data")
      return route.fulfill({
        json: url.searchParams.has("id")
          ? synthetic(+url.searchParams.get("id"))
          : { now, rows, latestEnd },
      });
    if (p === "/login.js")
      return route.fulfill({
        contentType: "application/javascript",
        body: "window.h10Auth={token:()=>'',observe:f=>f(true)}",
      });
    if (!["/", "/candles.js", "/ecg.js", "/ecg.css"].includes(p))
      return route.abort();
    return route.fulfill({
      path: "public/" + (p === "/" ? "index.html" : p.slice(1)),
    });
  });
  await page.goto("https://demo.invalid/");
  await page
    .getByText("Early beat to review", { exact: false })
    .first()
    .click();
  await page.getByText(/510 →/).waitFor();
  await page.evaluate(() => {
    const label = document.createElement("span");
    label.textContent = "SYNTHETIC DEMO";
    label.style.cssText =
      "font-weight:650;color:#805327;background:#fff0cf;padding:6px 10px;border-radius:6px;font-size:11px";
    document.querySelector("header b").after(label);
  });
  await page.screenshot({ path: "../docs/overview.png", fullPage: true });
  await page.getByRole("button", { name: /Signal disturbance/ }).click();
  await page.getByRole("button", { name: "5s" }).click();
  await page
    .getByText(/motion nearby/i)
    .first()
    .waitFor();
  assert.ok(await page.locator("#motion").evaluate((el) => el.open));
  await page.screenshot({ path: "../docs/motion.png", fullPage: true });
  await page.locator("#rates").press("ArrowLeft");
  await page.locator("#rates").press("Enter");
  await page
    .getByRole("heading", { name: "Heart rate", exact: true })
    .waitFor();
  await page.locator("#reason").filter({ hasText: /Peak / }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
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
  latestEnd += 15000;
  await page.reload();
  await page.getByText(/Review pending/).waitFor();
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  assert.deepEqual(errors, []);
  console.log("Synthetic dashboard, zoom, motion and mobile layout passed");
} finally {
  await browser.close();
}
