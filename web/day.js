import { detect, ready } from "./detect.js";
import { get, list, put } from "@vercel/blob";
import { gunzipSync } from "node:zlib";
export async function readSegment(id) {
  const b = await get("v1/" + id, { access: "private" });
  if (!b) return null;
  const raw = Buffer.from(await new Response(b.stream).arrayBuffer());
  return JSON.parse((raw[0] === 31 ? gunzipSync(raw) : raw).toString());
}
export async function summarize(d, id) {
  const review = await detect(d);
  const lines = d.ECG.trim().split("\n");
  const first = Number(lines[0].split(";")[1]),
    last = Number(lines.at(-1).split(";")[1]);
  return {
    id,
    end: d.end,
    start: d.end - Math.round((last - first) / 1e6),
    ...review,
  };
}
export async function day() {
  const now = Date.now(),
    since = now - 86400000,
    ids = [],
    seen = new Set();
  let cursor;
  do {
    const page = await list({ prefix: "v1/", limit: 1000, cursor });
    for (const b of page.blobs) {
      const id = b.pathname.slice(3),
        time = 9999999999999 - Number(id.slice(0, 13));
      if (time < since || seen.has(id.slice(14))) continue;
      ids.push(id);
      seen.add(id.slice(14));
    }
    cursor = page.cursor;
    if (
      page.blobs.length &&
      9999999999999 - Number(page.blobs.at(-1).pathname.slice(3, 16)) < since
    )
      break;
  } while (cursor);
  const path = "derived/last-day-v4.json";
  const b = await get(path, { access: "private", useCache: false });
  const stored = b ? await new Response(b.stream).json() : [];
  const map = new Map(stored.map((d) => [d.id, d])),
    todo = ids.filter((id) => !map.has(id));
  for (let i = 0; i < Math.min(32, todo.length); i += 8) {
    await Promise.all(
      todo.slice(i, i + 8).map(async (id) => {
        const d = await readSegment(id);
        if (d) map.set(id, await summarize(d, id));
      }),
    );
  }
  const rows = ids.map((id) => map.get(id)).filter(Boolean);
  if (todo.length)
    await put(path, JSON.stringify(rows), {
      access: "private",
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: "application/json",
    });
  let modelOK = false;
  try {
    modelOK = await ready();
  } catch (err) {
    console.error(
      "Model initialization failed",
      String(err.message).slice(0, 240),
    );
  }
  return { now, rows, remaining: ids.length - rows.length, modelOK };
}
