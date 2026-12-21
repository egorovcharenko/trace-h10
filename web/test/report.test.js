import test from "node:test";
import assert from "node:assert/strict";
import { report } from "../report.js";
import { day, month, dayMs } from "../day.js";
test("OpenHolter pair and sequence counts never inflate the early total", () => {
  const e = {
    kind: "Early beat · VES",
    label: "VES",
    premature: true,
    shape: [0, 1, 3, 8, 3, 1, 0],
  };
  const rows = [
    {
      features: {
        assessed: 60,
        usable: 60,
        compared: 70,
        move: 3,
        quiet: true,
      },
      beats: 70,
      issues: [
        { ...e, pair: true },
        { ...e },
        { ...e, sequence: 3 },
        { ...e },
        { ...e },
        { kind: "Shape only · VES", label: "VES", premature: false },
        { kind: "Signal gap" },
      ],
    },
  ];
  const { current: c, groups } = report(rows, {}, Date.now());
  assert.deepEqual(
    [c.early, c.shapeOnly, c.pairs, c.runs, c.ves, c.quietFlags, c.assessed],
    [5, 1, 1, 1, 6, 5, 60],
  );
  assert.deepEqual(groups, [5]);
});
test("archive remains available with no recordings today", async () => {
  const now = Date.now(),
    latest = now - 3 * dayMs;
  const load = async () => ({
    rows: [],
    history: { [latest]: { early: 2 }, [now - 33 * dayMs]: { early: 1 } },
  });
  assert.equal(
    (await day(now, load, async () => ({ blobs: [] }))).report.current.beats,
    0,
  );
  assert.deepEqual((await month(now, load)).hours, [[latest, { early: 2 }]]);
});
