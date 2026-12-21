# SPDX-License-Identifier: AGPL-3.0-or-later
"""Independent scheduled analyzer. Return aggregate operational counts only."""

import asyncio
import gzip
import hmac
import json
import logging
import traceback
import os
import re
import time
from http.server import BaseHTTPRequestHandler

os.environ["OPENBLAS_NUM_THREADS"] = "1"
os.environ["OMP_NUM_THREADS"] = "1"
os.environ["MPLCONFIGDIR"] = "/tmp/plot-config"
# Do not emit object URLs or upload identifiers in routine HTTP logs.
for name in ("httpx", "httpx2", "httpcore", "httpcore2"):
    logging.getLogger(name).setLevel(logging.WARNING)
CACHE = "derived/openholter-day-v1.json"
OUTPUT = "derived/companion-v1.json"


def authorized(token):
    key = os.environ.get("CRON_SECRET", "")
    return (
        len(key) >= 32
        and key != os.environ.get("INGEST")
        and hmac.compare_digest(token.encode(), ("Bearer " + key).encode())
    )


async def run_job(store, now):
    async def read(key):
        return (await store.get_blob(key, access="private")).body

    try:
        latest = json.loads(await read(CACHE))
    except store.BlobNotFoundError:
        return {"processed": 0}
    rows = sorted(
        (
            r
            for r in latest["rows"]
            if now - 86400000 <= r["end"] <= now
            and re.fullmatch(r"\d{13}-[a-f0-9]{20}\.json", r["id"])
        ),
        key=lambda r: r["start"],
    )
    if not rows:
        return {"processed": 0}
    ids = [r["id"] for r in rows]
    try:
        existing = json.loads(await read(OUTPUT))
        if existing.get("ids") == ids or existing.get("at", 0) >= now:
            return {"processed": 0}
    except store.BlobNotFoundError:
        pass
    from companion.analyze import decode, analyze

    async def fetch(key):
        raw = await read("v1/" + key)
        if raw[:2] == b"\x1f\x8b":
            raw = gzip.decompress(raw)
        data = json.loads(raw)
        data["id"] = key
        return decode(data)

    from companion.analyze import split_before, valid_segment

    group, result = [], {}
    for i in range(0, len(ids), 10):
        batch = await asyncio.gather(*(fetch(key) for key in ids[i : i + 10]))
        for row in batch:
            if not valid_segment(row):
                analyze(group, result)
                group = []
                continue
            if group and split_before(group, row):
                analyze(group, result)
                group = []
            group.append(row)
    analyze(group, result)
    if not result:
        return {"processed": 0, "skipped": len(ids)}
    body = json.dumps(
        {"at": now, "ids": ids, "summary": result},
        separators=(",", ":"),
        allow_nan=False,
    ).encode()
    await store.put_blob(
        OUTPUT,
        body,
        access="private",
        content_type="application/json",
        allow_overwrite=True,
        add_random_suffix=False,
        cache_control_max_age=60,
    )
    return {"processed": len(result), "skipped": len(ids) - len(result)}


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if not authorized(self.headers.get("Authorization", "")):
            self.send_response(401)
            self.end_headers()
            return
        try:
            from vercel import blob

            data = asyncio.run(run_job(blob, int(time.time() * 1000)))
            code = 200
        except Exception as exc:
            print(
                "Overnight review failed",
                type(exc).__name__,
                [
                    (x.name, x.lineno)
                    for x in traceback.extract_tb(exc.__traceback__)[-5:]
                ],
                flush=True,
            )
            data = {"error": "Overnight review unavailable"}
            code = 503
        self.send_response(code)
        self.send_header("Cache-Control", "private, no-store")
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(data).encode())
