"""Run from web with python -B -m unittest discover -s test -p overnight.py"""

import asyncio
import gzip
import json
import os
import unittest
from unittest.mock import patch
from types import SimpleNamespace
from api import overnight


class Store:
    class BlobNotFoundError(Exception):
        pass

    def __init__(self):
        self.items = {}
        self.reads = []

    async def get_blob(self, key, access):
        assert access == "private"
        self.reads.append(key)
        if key not in self.items:
            raise self.BlobNotFoundError()
        return SimpleNamespace(body=self.items[key])

    async def put_blob(self, key, body, **kw):
        assert kw["access"] == "private" and not kw["add_random_suffix"]
        self.items[key] = body


class Checks(unittest.TestCase):
    def test_auth(self):
        with patch.dict(os.environ, {"CRON_SECRET": "z" * 48, "INGEST": "x" * 64}):
            self.assertFalse(overnight.authorized(""))
            self.assertFalse(overnight.authorized("Bearer " + "x" * 64))
            self.assertTrue(overnight.authorized("Bearer " + "z" * 48))

    def test_no_data(self):
        store = Store()
        self.assertEqual(
            asyncio.run(overnight.run_job(store, 1700000000000)), {"processed": 0}
        )
        self.assertEqual(store.reads, [overnight.CACHE])

    def test_runs(self):
        store = Store()
        key = "8299999999999-0123456789abcdef0123.json"
        data = {
            "end": 1700000000000,
            "ECG": "\n".join(
                f"s;{round(i * 1e9 / 130)};0;{1000 if i % 104 == 42 else 0}"
                for i in range(7800)
            ),
        }
        store.items["v1/" + key] = gzip.compress(json.dumps(data).encode())
        store.items[overnight.CACHE] = json.dumps(
            {"rows": [dict(id=key, end=data["end"], start=data["end"] - 60000)]}
        ).encode()
        self.assertEqual(
            asyncio.run(overnight.run_job(store, data["end"]))["processed"], 1
        )
        self.assertGreater(
            json.loads(store.items[overnight.OUTPUT])["summary"][key]["peaks"], 70
        )
        self.assertNotIn(b"ECG", store.items[overnight.OUTPUT])
        self.assertEqual(
            asyncio.run(overnight.run_job(store, data["end"] + 20)), {"processed": 0}
        )
        self.assertEqual(store.reads.count("v1/" + key), 1)
