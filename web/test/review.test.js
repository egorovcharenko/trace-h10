import assert from "node:assert/strict";
import { review } from "../review.js";
import { day } from "../day.js";
import handler from "../api/review.js";
const now = Date.now(),
  key = (i, end = now - i * 60000) =>
    9999999999999 - end + "-" + String(i).padStart(20, "0") + ".json";
let ids = [],
  rows = [],
  writes = 0,
  reads = 0,
  scored = 0;
const scan = async () => ({
  blobs: ids.map((id) => ({ pathname: "v1/" + id })),
});
const load = async () => ({ rows, etag: rows.length ? "test" : undefined });
const write = async (p, json, opts) => {
  assert.equal(opts.access, "private");
  if (rows.length) assert.equal(opts.ifMatch, "test");
  rows = JSON.parse(json);
  writes++;
};
const read = async (id) => {
  reads++;
  return {
    end: 9999999999999 - Number(id.slice(0, 13)),
    ECG: Array.from(
      { length: 7800 },
      (_, i) =>
        "x;" +
        Math.round((i * 1e9) / 130) +
        ";0;" +
        (i % 130 === 65 ? 1000 : 0),
    ).join("\n"),
  };
};
const score = async (d, id) => {
  scored++;
  return { id, end: d.end };
};
const tick = (extra) =>
  review({ now, scan, load, read, score, write, ...extra });
await tick();
assert.equal(writes + reads + scored, 0);
ids = [0, 1, 2, 3, 4, 1441].map((i) => key(i));
assert.equal((await day(now, load, scan)).rows.length, 0);
assert.equal(reads, 0);
assert.equal((await tick()).processed, 5);
assert.equal(writes, 1);
await tick();
await day(now, load, scan);
assert.deepEqual([reads, writes, scored], [5, 1, 5]);
ids.unshift(key(7, now - 2000));
assert.equal((await tick()).processed, 1);
ids.unshift(key(8, now + 20));
assert.equal((await tick({ read: async () => null })).failed, 1);
assert.equal(writes, 2);
assert.equal((await tick({ score: undefined })).processed, 1);
assert.equal(rows[0].ecg, 7800);
const res = {
  setHeader() {},
  status(s) {
    this.s = s;
    return this;
  },
  end() {},
};
delete process.env.CRON_SECRET;
await handler(
  { headers: { authorization: "Bearer undefined" }, method: "GET" },
  res,
);
assert.equal(res.s, 401);
process.env.CRON_SECRET = "x".repeat(64);
await handler(
  { headers: { authorization: "Bearer invalid" }, method: "GET" },
  res,
);
assert.equal(res.s, 401);
await handler(
  {
    headers: { authorization: "Bearer " + process.env.CRON_SECRET },
    method: "POST",
  },
  res,
);
assert.equal(res.s, 405);
process.env.INGEST = process.env.CRON_SECRET;
await handler(
  { headers: { authorization: "Bearer " + process.env.INGEST }, method: "GET" },
  res,
);
assert.equal(res.s, 401);
const { ready } = await import("../detect.js");
assert.ok(await ready());
console.log(
  "Idle, dashboard reads, five uploads, expiry, dedup, late upload, failure retry, synthetic ECG, model and access checks passed",
);
ids.unshift(key(9, now + 45));
const weakLoad = async () => ({ rows, etag: 'W/"old"' });
await assert.rejects(
  tick({ load: weakLoad, metadata: async () => ({ etag: '"new"' }) }),
  /Summary changed/,
);
await tick({
  load: weakLoad,
  metadata: async () => ({ etag: '"old"' }),
  write: async (p, v, o) => assert.equal(o.ifMatch, '"old"'),
});
console.log("Strong version and conflict tests passed");
ids = Array.from({ length: 70 }, (_, i) => key(i));
rows = [];
assert.equal((await tick()).remaining, 6);
assert.equal((await tick()).processed, 6);
assert.equal((await tick()).processed, 0);
let pages = 0;
const pageScan = async ({ cursor }) => {
  pages++;
  const items = cursor ? ids.slice(30) : ids.slice(0, 30);
  return {
    blobs: items.map((id) => ({ pathname: "v1/" + id })),
    cursor: cursor ? undefined : "next",
  };
};
assert.equal((await tick({ scan: pageScan })).processed, 0);
assert.equal(pages, 2);
ids = [key(12, now), key(12, now - 15000)];
rows = [];
assert.equal((await tick()).processed, 1);
assert.equal(rows[0].id, ids[0]);
console.log("Backlog, pagination and duplicate upload tests passed");
