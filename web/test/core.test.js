import { test } from "node:test";
import assert from "node:assert/strict";
import { gzipSync } from "node:zlib";
import handler from "../api/data.js";

import { parseUpload } from "../validate.js";
const make = (bpm = 80) => {
  const d = { end: Date.now(), ECG: "", RR: "", ACC: "", HR: "" };
  for (let i = 0; i < 1300; i++) {
    const time = new Date(d.end - 10000 + (i * 1000) / 130)
      .toISOString()
      .slice(0, -1);
    const ns = Math.round((i * 1e9) / 130);
    const wave = Math.round(
      1050 * Math.exp(-1 * (((i % (7800 / bpm)) - 25) / 2) ** 2),
    );
    d.ECG += [time, ns, i, wave].join(";") + "\n";
    if (i % 130 === 0) {
      d.HR += time + ";" + bpm + "\n";
      d.RR += time + ";" + Math.round(60000 / bpm) + "\n";
    }
  }
  return d;
};
test("compressed upload round trip", () => {
  const d = make();
  assert.deepEqual(
    parseUpload({ packed: gzipSync(JSON.stringify(d)).toString("base64") }),
    d,
  );
});
test("malformed, duplicate or out-of-order samples fail closed", () => {
  const d = make();
  for (const x of [
    null,
    {},
    { ...d, ECG: " " },
    { ...d, HR: "bad" },
    { ...d, ECG: d.ECG + d.ECG },
    { ...d, unexpected: true },
    { packed: "bad" },
  ])
    assert.throws(() => parseUpload(x));
});
test("read and write require different credentials", async () => {
  const res = {
    setHeader() {},
    status(s) {
      this.code = s;
      return this;
    },
    json() {
      return this.code;
    },
  };
  for (const method of ["GET", "POST"])
    assert.equal(await handler({ method, headers: {}, query: {} }, res), 401);
});
test("upload credential cannot trigger or read a manual review", async () => {
  const old = process.env.INGEST;
  try {
    process.env.INGEST = "f".repeat(64);
    const res = {
      setHeader() {},
      status(s) {
        this.code = s;
        return this;
      },
      json() {
        return this.code;
      },
    };
    for (const method of ["GET", "POST"])
      assert.equal(
        await handler(
          {
            method,
            headers: { authorization: "Bearer " + process.env.INGEST },
            query: { view: "full" },
          },
          res,
        ),
        401,
      );
  } finally {
    if (old === undefined) delete process.env.INGEST;
    else process.env.INGEST = old;
  }
});
