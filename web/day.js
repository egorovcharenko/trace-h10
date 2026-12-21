import { report } from "./report.js";
import { get, list } from "@vercel/blob";
import { gunzipSync } from "node:zlib";
export const cachePath = "derived/openholter-day-v1.json";
export const dayMs = 86400000;
export async function readSegment(id) {
  const b = await get("v1/" + id, { access: "private" });
  if (!b) return null;
  const raw = Buffer.from(await new Response(b.stream).arrayBuffer());
  return JSON.parse((raw[0] === 31 ? gunzipSync(raw) : raw).toString());
}
export async function saved(now) {
  const b = await get(cachePath, { access: "private", useCache: false });
  const { rows, history } = b
    ? await new Response(b.stream).json()
    : { rows: [], history: {} };
  return {
    rows: rows.filter((row) => row.end >= now - dayMs),
    history,
    etag: b?.blob.etag,
  };
}
export function endOf(id) {
  return 9999999999999 - Number(id.slice(0, 13));
}
// The dashboard reads results and recent upload metadata only.
export async function day(now = Date.now(), load = saved, scan = list) {
  const [{ rows, history = {} }, page] = await Promise.all([
    load(now),
    scan({ prefix: "v1/", limit: 2 }),
  ]);
  const latest = page.blobs
    .map((b) => b.pathname.slice(3))
    .find((id) => endOf(id) >= now - dayMs);
  return {
    now,
    rows,
    report: report(rows, history, now),
    latestEnd: latest ? endOf(latest) : null,
  };
}

export async function month(now = Date.now(), load = saved) {
  const { history } = await load(now);
  const hours = Object.entries(history)
    .filter(([h]) => +h >= now - 31 * dayMs && +h <= now)
    .map(([h, v]) => [+h, v])
    .sort((a, b) => a[0] - b[0]);
  return { now, hours };
}

// Optional companion results use the same owner check as the ECG timeline.
export async function companion(now = Date.now(), read = get) {
  const b = await read("derived/companion-v1.json", {
    access: "private",
    useCache: false,
  });
  if (!b) return { summary: {} };
  const { at, summary, ids = [] } = await new Response(b.stream).json();
  // The worker records every attempted upload. Some have too little usable signal.
  for (const id of ids) if (!summary[id]) summary[id] = { skipped: true };
  const valid = Object.entries(summary).filter(
    ([id]) => endOf(id) >= now - dayMs,
  );
  return { at, summary: Object.fromEntries(valid) };
}
