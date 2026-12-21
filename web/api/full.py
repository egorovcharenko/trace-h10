# SPDX-License-Identifier: AGPL-3.0-or-later
import asyncio
import hashlib
import hmac
import json
import logging
import os
import re
import time
from http.server import BaseHTTPRequestHandler

os.environ["OPENBLAS_NUM_THREADS"] = "1"
os.environ["OMP_NUM_THREADS"] = "1"
os.environ["MPLCONFIGDIR"] = "/tmp/plot-config"
for name in ("httpx", "httpx2", "httpcore", "httpcore2"):
    logging.getLogger(name).setLevel(logging.WARNING)


def authorized(value, now):
    key = os.environ.get("CRON_SECRET", "")
    match = re.fullmatch(r"Bearer (\d{13})\.([a-f0-9]{64})", value)
    if not match or len(key) < 32 or key == os.environ.get("INGEST"):
        return False
    ts, signature = match.groups()
    expected = hmac.new(
        key.encode(), ("full-v1:" + ts).encode(), hashlib.sha256
    ).hexdigest()
    return -5000 <= now - int(ts) <= 60000 and hmac.compare_digest(signature, expected)


class handler(BaseHTTPRequestHandler):
    def do_POST(self):
        now = int(time.time() * 1000)
        code, data = 401, {}
        if authorized(self.headers.get("Authorization", ""), now):
            try:
                from vercel import blob

                from companion.full import run

                data = asyncio.run(run(blob, now))
                code = 200
            except Exception as exc:  # noqa: BLE001 - never log private storage errors
                print("Manual review failed", type(exc).__name__, flush=True)
                code = 503
        self.send_response(code)
        self.send_header("Cache-Control", "private, no-store")
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(data).encode())
