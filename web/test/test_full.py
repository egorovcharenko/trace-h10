# SPDX-License-Identifier: AGPL-3.0-or-later
import asyncio
import hashlib
import hmac
import json
import os
import unittest
from datetime import UTC, datetime
from types import SimpleNamespace
from unittest.mock import patch

from api.full import authorized
from companion import full

NOW = 1700000000000


class Store:
    BlobError = FileExistsError

    class BlobNotFoundError(Exception):
        pass

    def __init__(self):
        self.items = {
            "derived/openholter-day-v1.json": b"live",
            "derived/companion-v1.json": b"rest",
        }
        self.reads = []
        self.stamp = NOW

    def add(self, i):
        end = NOW - (10 - i) * 60000
        key = f"v1/{9999999999999 - end}-{i:020x}.json"
        self.items[key] = json.dumps(
            {
                "end": end,
                "ECG": "\n".join(
                    f"s;{round(j * 1e9 / 130)};0;{1000 if j % 104 == 42 else 0}"
                    for j in range(i * 7800, (i + 1) * 7800)
                ),
            }
        ).encode()
        return key

    async def query_blobs(self, prefix, page_size):
        for k in sorted(self.items):
            if k.startswith(prefix):
                yield await self.head_blob(k)

    async def head_blob(self, k):
        if k not in self.items:
            raise self.BlobNotFoundError()
        return SimpleNamespace(
            pathname=k,
            uploaded_at=datetime.fromtimestamp(self.stamp / 1000, UTC),
            etag=hashlib.sha256(self.items[k]).hexdigest(),
        )

    async def get_blob(self, k, access):
        assert access == "private"
        self.reads.append(k)
        info = await self.head_blob(k)
        info.etag = "W/" + info.etag
        return SimpleNamespace(body=self.items[k], metadata=info)

    async def put_blob(self, k, body, **opts):
        assert (
            k.startswith(full.ROOT)
            and not opts["allow_overwrite"]
            and opts["access"] == "private"
        )
        if k in self.items:
            raise FileExistsError()
        self.items[k] = body
        return await self.head_blob(k)

    async def delete_blob(self, k, if_match):
        assert k == full.LOCK and if_match == (await self.head_blob(k)).etag
        del self.items[k]


class Tests(unittest.TestCase):
    def test_access(self):
        with patch.dict(os.environ, {"CRON_SECRET": "a" * 64, "INGEST": "b" * 64}):
            sig = hmac.new(
                b"a" * 64, f"full-v1:{NOW}".encode(), hashlib.sha256
            ).hexdigest()
            token = f"Bearer {NOW}.{sig}"
            self.assertTrue(authorized(token, NOW))
            self.assertFalse(authorized(token, NOW + 61000))
            for val in ["", "Bearer " + "a" * 64, "Bearer " + "b" * 64, token + "1"]:
                self.assertFalse(authorized(val, NOW))

    def test_empty_and_lock(self):
        s = Store()
        self.assertEqual(asyncio.run(full.run(s, NOW))["state"], "empty")
        s.items[full.LOCK] = b"other"
        self.assertEqual(asyncio.run(full.run(s, NOW))["state"], "busy")
        self.assertEqual(s.items[full.LOCK], b"other")
        self.assertEqual(asyncio.run(full.run(s, NOW + 301000))["state"], "empty")

    @patch.object(full, "SIZE", 3)
    def test_resume_and_isolation(self):
        s = Store()
        for i in range(6):
            s.add(i)
        originals = s.items.copy()
        self.assertEqual(asyncio.run(full.run(s, NOW))["done"], 3)
        s.add(6)
        with (
            patch.object(full, "score", side_effect=TimeoutError),
            self.assertRaises(TimeoutError),
        ):
            asyncio.run(full.run(s, NOW + 1))
        self.assertFalse(any(k.startswith(full.ROOT + "reports/") for k in s.items))
        self.assertNotIn(full.LOCK, s.items)
        result = asyncio.run(full.run(s, NOW + 2))["report"]
        self.assertEqual(result["uploads"], 6)
        self.assertTrue(280 < result["beats"] < 320)
        old = s.items.copy()
        for i in range(3):
            new = asyncio.run(full.run(s, NOW + 3 + i))
        self.assertEqual(new["report"]["uploads"], 7)
        s.reads.clear()
        self.assertTrue(asyncio.run(full.run(s, NOW + 7))["reused"])
        self.assertFalse(any(k.startswith("v1/") for k in s.reads))
        for k, v in {**old, **originals}.items():
            self.assertEqual(s.items[k], v)

    def test_changed_input_does_not_publish(self):
        s = Store()
        key = s.add(0)
        asyncio.run(full.plan(s, NOW))
        s.items[key] += b" "
        self.assertEqual(asyncio.run(full.run(s, NOW + 1))["state"], "changed")
        self.assertFalse(any(k.startswith(full.ROOT + "reports/") for k in s.items))
        self.assertEqual(asyncio.run(full.run(s, NOW + 2))["state"], "complete")

    def test_competing_writer(self):
        s = Store()

        async def competing_create(*args, **kwargs):
            s.items[full.LOCK] = b"other"
            raise FileExistsError()

        with patch.object(s, "put_blob", competing_create):
            self.assertEqual(asyncio.run(full.run(s, NOW))["state"], "busy")
        self.assertEqual(s.items[full.LOCK], b"other")
