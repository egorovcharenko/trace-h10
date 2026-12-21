# SPDX-License-Identifier: AGPL-3.0-or-later
import asyncio
import json
import unittest
from types import SimpleNamespace
from unittest.mock import patch

from overnight import Store

from api import review as route
from companion import review


class Archive(Store):
    async def query_blobs(self, prefix, page_size):
        for path in sorted(self.items):
            if path.startswith(prefix):
                yield SimpleNamespace(pathname=path)

    def add(self, i):
        end = 1700000000000 + i * 60000
        key = f"{9999999999999 - end}-{i:020x}.json"
        ecg = "\n".join(
            f"s;{round(j * 1e9 / 130)};0;{1000 if j % 104 == 42 else 0}"
            for j in range(i * 7800, (i + 1) * 7800)
        )
        self.items["v1/" + key] = json.dumps({"end": end, "ECG": ecg}).encode()
        return end

    def rows(self):
        return json.loads(self.items[review.CACHE])["rows"]


class Checks(unittest.TestCase):
    def test_revisit_edges(self):
        store = Archive()
        store.add(0)
        now = store.add(1)
        asyncio.run(route.run_job(store, now))
        self.assertEqual(sum(r["beats"] for r in store.rows()), 0)
        for i in range(2, 6):
            now = store.add(i)
        asyncio.run(route.run_job(store, now))
        rows = store.rows()
        self.assertEqual(rows[0]["beats"] + rows[-1]["beats"], 0)
        self.assertGreater(sum(r["beats"] for r in rows), 280)
        self.assertFalse(any(r["issues"] for r in rows))
        store.reads.clear()
        self.assertEqual(asyncio.run(route.run_job(store, now)), {"processed": 0})
        self.assertEqual(store.reads, [review.CACHE])
        now = store.add(8)
        asyncio.run(route.run_job(store, now))
        self.assertEqual(store.rows()[0]["features"]["assessed"], 0)

    def test_labels_across_uploads(self):
        store = Archive()
        for i in range(4):
            now = store.add(i)
        events = [
            {
                "t": t,
                "kind": k,
                "premature": early,
                "couplet": t < 121,
                "rr_ms": 500,
                "pause_ms": 1050,
                "ref_ms": 800,
            }
            for t, k, early in [
                (119.75, "sves", True),
                (120.25, "ves", True),
                (130, "ves", False),
            ]
        ]
        with patch.object(
            review.beats, "classify_beats", return_value={"details": events, "runs": []}
        ):
            result = asyncio.run(review.update(store, now, True))
        self.assertEqual(
            [result[k] for k in ["early", "shapeOnly", "pairs", "sves", "ves"]],
            [2, 1, 1, 1, 2],
        )
        links = [
            l
            for h in json.loads(store.items[review.CACHE])["history"].values()
            for l in h["links"]
        ]
        self.assertEqual(len(links), 3)
        self.assertNotEqual(links[0][1], links[1][1])
        self.assertAlmostEqual(links[1][0] - links[0][0], 500, delta=8)
