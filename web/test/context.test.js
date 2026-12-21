import test from "node:test";
import assert from "node:assert/strict";
import { contextFor } from "../context.js";
import { companion } from "../day.js";
test("RR histogram, SD and uncertain posture", () => {
  const RR = Array.from(
    { length: 60 },
    (_, i) => "s;" + (i % 2 ? 810 : 790),
  ).join("\n");
  const ACC = Array(1500).fill("s;0;-995;0;100").join("\n");
  assert.deepEqual(contextFor({ RR, ACC }, { quiet: true, rmssd: 20 }), {
    pose: "Upright",
    density: [21, 30, 22, 30],
    sd: 10,
  });
  assert.deepEqual(contextFor({ RR, ACC }, { quiet: false }), {
    density: [21, 30, 22, 30],
  });
  assert.deepEqual(contextFor({ RR: "s;200\ns;2100" }, { quiet: true }), {
    density: [],
  });
});
test("optional companion uses private reads, excludes old records and omits id list", async () => {
  const now = Date.now(),
    id = 9999999999999 - now + "-example.json";
  assert.deepEqual(await companion(now, async () => null), { summary: {} });
  assert.deepEqual(
    await companion(now, async (path, opts) => {
      assert.equal(opts.access, "private");
      return {
        stream: JSON.stringify({
          at: now,
          ids: [id],
          summary: {
            [id]: { peaks: 60 },
            "9999999999999-expired.json": { peaks: 70 },
          },
        }),
      };
    }),
    { at: now, summary: { [id]: { peaks: 60 } } },
  );
});
