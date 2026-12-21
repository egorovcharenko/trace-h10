# SPDX-License-Identifier: AGPL-3.0-or-later
"""Independent scheduled analyzer. Return aggregate operational counts only."""

import asyncio
import hmac
import json
import logging
import os
import time
import traceback
from http.server import BaseHTTPRequestHandler

os.environ["OPENBLAS_NUM_THREADS"] = "1"
os.environ["OMP_NUM_THREADS"] = "1"
os.environ["MPLCONFIGDIR"] = "/tmp/plot-config"
# Do not emit object URLs or upload identifiers in routine HTTP logs.
for name in ("httpx", "httpx2", "httpcore", "httpcore2"):
    logging.getLogger(name).setLevel(logging.WARNING)


def authorized(token):
    key = os.environ.get("CRON_SECRET", "")
    return (
        len(key) >= 32
        and key != os.environ.get("INGEST")
        and hmac.compare_digest(token.encode(), ("Bearer " + key).encode())
    )


async def run_job(store, now):
    from companion.review import update

    result = await update(store, now)
    return {"processed": result["processed"]}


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
        except Exception as exc:  # noqa: BLE001 - redact storage errors at HTTP boundary
            print(
                "OpenHolter review failed",
                type(exc).__name__,
                [
                    (x.name, x.lineno)
                    for x in traceback.extract_tb(exc.__traceback__)[-5:]
                ],
                flush=True,
            )
            data = {"error": "OpenHolter review unavailable"}
            code = 503
        self.send_response(code)
        self.send_header("Cache-Control", "private, no-store")
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps(data).encode())
