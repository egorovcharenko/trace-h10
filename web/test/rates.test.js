import assert from "node:assert/strict";
import { rates } from "../rates.js";
import { review } from "../review.js";
const end = Date.UTC(2026, 0, 1, 1, 5, 1);
const d = {
  end,
  ECG: "2026-01-01T13:05:01.000;0;0;0",
  HR: [
    "04:58;65",
    "04:59;73",
    "04:57;70",
    "05:00;84",
    "05:01;0",
    "05:01;300",
    "00:01;60",
  ]
    .map((s) => "2026-01-01T13:" + s.replace(";", ".000;"))
    .join("\n"),
};
const bars = rates(d);
assert.equal(bars.length, 2);
assert.deepEqual(bars[0], {
  k: end - 301000,
  first: end - 4000,
  last: end - 2000,
  open: 70,
  close: 73,
  low: 65,
  high: 73,
  peak: end - 2000,
});
assert.equal(bars[1].open, 84);
assert.deepEqual(rates({ ...d, HR: "" }), []);
const id = 9999999999999 - end + "-00000000000000000001.json";
let rows = [{ id, end, issues: [{ at: end }] }],
  reads = 0;
const tick = () =>
  review({
    now: end,
    scan: async () => ({ blobs: [{ pathname: "v1/" + id }] }),
    load: async () => ({ rows }),
    read: async () => {
      reads++;
      return d;
    },
    score: () => assert.fail(),
    write: async (_, json) => {
      rows = JSON.parse(json);
    },
  });
await tick();
await tick();
assert.equal(reads, 1);
assert.deepEqual(rows, [{ id, end, issues: [{ at: end }], rates: bars }]);
