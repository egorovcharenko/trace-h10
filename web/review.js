import { contextFor } from "./context.js";
import { historyFor } from "./report.js";
import { rates } from "./rates.js";
import { list, put, head } from "@vercel/blob";
import { cachePath, dayMs, endOf, readSegment, saved } from "./day.js";

async function analyze(d, id) {
  const { detect } = await import("./detect.js");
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

export async function review({
  now = Date.now(),
  scan = list,
  load = saved,
  read = readSegment,
  score = analyze,
  write = put,
  metadata = head,
} = {}) {
  const since = now - dayMs,
    ids = [],
    seen = new Set();
  let cursor;
  do {
    const page = await scan({ prefix: "v1/", limit: 1000, cursor });
    for (const b of page.blobs) {
      const id = b.pathname.slice(3);
      if (endOf(id) < since || seen.has(id.slice(14))) continue;
      ids.push(id);
      seen.add(id.slice(14));
    }
    cursor = page.cursor;
    if (page.blobs.length && endOf(page.blobs.at(-1).pathname.slice(3)) < since)
      break;
  } while (cursor);
  const report = { processed: 0, failed: 0, remaining: 0 };
  if (!ids.length) return report;
  const { rows, etag, history } = await load(now);
  const map = new Map(rows.map((row) => [row.id, row]));
  const todo = ids
    .filter((id) => !map.has(id))
    .concat(
      ids.filter(
        (id) =>
          map.has(id) &&
          (!map.get(id).rates || (map.get(id).features && !map.get(id).extra)),
      ),
    );
  if (!todo.length) return report;
  // Leave time for the final write. A failed segment is retried next tick.
  const deadline = Date.now() + 42000;
  for (
    let i = 0;
    i < Math.min(64, todo.length) && Date.now() < deadline;
    i += 8
  ) {
    await Promise.all(
      todo.slice(i, i + 8).map(async (id) => {
        try {
          const segment = await read(id);
          if (!segment) throw Error("Missing segment");
          const row = map.get(id) ?? (await score(segment, id));
          map.set(id, {
            ...row,
            ...(row.features
              ? { extra: contextFor(segment, row.features) }
              : {}),
            rates: rates(segment),
          });
          report.processed++;
        } catch {
          report.failed++;
        }
      }),
    );
  }
  const next = ids.map((id) => map.get(id)).filter(Boolean);
  report.remaining = todo.length - report.processed;
  if (!report.processed) return report;
  // Compressed GET responses can carry a weak ETag. Require the matching
  // strong origin version before a conditional write, never overwrite a newer run.
  let version = etag;
  if (etag?.startsWith("W/")) {
    const origin = await metadata(cachePath, { access: "private" });
    if (!origin.etag || origin.etag !== etag.slice(2))
      throw Error("Summary changed");
    version = origin.etag;
  }
  await write(
    cachePath,
    JSON.stringify(
      history ? { rows: next, history: historyFor(history, next, now) } : next,
    ),
    {
      access: "private",
      addRandomSuffix: false,
      contentType: "application/json",
      ...(version
        ? { allowOverwrite: true, ifMatch: version }
        : { allowOverwrite: false }),
    },
  );
  return report;
}
