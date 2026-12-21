import test from "node:test";
import assert from "node:assert/strict";

import { companion } from "../day.js";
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
