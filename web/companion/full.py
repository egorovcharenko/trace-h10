# SPDX-License-Identifier: AGPL-3.0-or-later
"""Private, append-only manual reviews. Never write live summaries or recordings."""

import asyncio
import gzip
import hashlib
import json
import secrets

from companion.review import (
    ID,
    classify,
    end_id,
    prepare,
    split_before,
    summarize,
    valid_segment,
)

ROOT = "derived/full-v1/"
LOCK = ROOT + "lease"
SIZE = 480
MARGIN = 5
FIELDS = (
    "beats",
    "assessed",
    "early",
    "shapeOnly",
    "ves",
    "sves",
    "unknown",
    "pairs",
    "runs",
)


class ChangedRecording(Exception):
    """The input no longer matches the frozen version."""


def encode(value):
    return json.dumps(value, allow_nan=False, separators=(",", ":")).encode()


def digest(value):
    return hashlib.sha256(encode(value)).hexdigest()


async def create(store, path, value):
    return await store.put_blob(
        ROOT + path,
        encode(value),
        access="private",
        allow_overwrite=False,
        add_random_suffix=False,
        content_type="application/json",
        cache_control_max_age=60,
    )


async def read(store, path):
    try:
        return json.loads((await store.get_blob(ROOT + path, access="private")).body)
    except store.BlobNotFoundError:
        return None


async def latest(store, folder):
    async for item in store.query_blobs(prefix=ROOT + folder + "/", page_size=1):
        return item.pathname[len(ROOT) :]
    return None


async def plan(store, now):
    last = await latest(store, "plans")
    prior = await read(store, last) if last else None
    if (
        prior
        and now - prior["at"] < 86400000
        and not await read(store, prior["output"])
        and not await read(store, "invalid/" + prior["output"])
    ):
        return prior
    seen = set()
    items = []
    async for b in store.query_blobs(prefix="v1/", page_size=1000):
        key = b.pathname[3:]
        if (
            not ID.fullmatch(key)
            or key[14:] in seen
            or b.uploaded_at.timestamp() * 1000 > now
        ):
            continue
        seen.add(key[14:])
        items.append([key, b.etag])
    if not items:
        return None
    items.reverse()
    signature = digest(items)
    if (
        prior
        and prior["signature"] == signature
        and not await read(store, "invalid/" + prior["output"])
    ):
        return prior
    name = str(9999999999999 - now) + "-" + signature + ".json"
    job = {
        "items": items,
        "at": now,
        "signature": signature,
        "output": "reports/" + name,
    }
    await create(store, "plans/" + name, job)
    return job


async def score(store, items, left, right):
    async def fetch(item):
        key, tag = item
        if not ID.fullmatch(key):
            raise ValueError("Invalid recording identifier")
        obj = await store.get_blob("v1/" + key, access="private")
        if not obj.metadata.etag or obj.metadata.etag.removeprefix(
            "W/"
        ) != tag.removeprefix("W/"):
            raise ChangedRecording()
        raw = obj.body
        data = json.loads(gzip.decompress(raw) if raw[:2] == b"\x1f\x8b" else raw)
        if data["end"] != end_id(key):
            raise ValueError("Recording timestamp mismatch")
        data["id"] = key
        return prepare(data)

    group = []
    rows = []
    for start in range(0, len(items), 10):
        for item in await asyncio.gather(
            *(fetch(x) for x in items[start : start + 10])
        ):
            row, info, _ = item
            rows.append(info)
            valid = valid_segment(row)
            if group and (not valid or split_before([group[0][0], group[-1][0]], row)):
                classify(group)
                group = []
            if valid:
                group.append(item)
    classify(group)
    stats = summarize(rows[left:right])
    return {k: stats[k] for k in (*FIELDS, "links")}


async def step(store, now):
    job = await plan(store, now)
    if not job:
        return {"state": "empty"}
    complete = await read(store, job["output"])
    if complete:
        return {"state": "complete", "report": complete, "reused": True}
    items = job["items"]
    n = len(items)
    totals = dict.fromkeys(FIELDS, 0)
    examples = []
    processed = False
    for i in range(0, n, SIZE):
        lo = max(0, i - MARGIN)
        batch = items[lo : i + SIZE + MARGIN]
        left = i - lo
        right = min(n, i + SIZE) - lo
        key = "parts/" + digest([batch, left, right]) + ".json"
        stats = await read(store, key)
        if stats is None:
            if processed:
                return {"state": "running", "done": i, "total": n}
            try:
                stats = await score(store, batch, left, right)
            except (ChangedRecording, store.BlobNotFoundError):
                await create(store, "invalid/" + job["output"], {"at": now})
                return {"state": "changed"}
            await create(store, key, stats)
            processed = True
        for k in FIELDS:
            totals[k] += stats[k]
        examples = (examples + stats["links"])[-100:]
    if (
        totals["early"] + totals["shapeOnly"]
        != totals["ves"] + totals["sves"] + totals["unknown"]
    ):
        raise ValueError("Incomplete totals")
    result = {
        **totals,
        "at": job["at"],
        "uploads": n,
        "first": end_id(items[0][0]),
        "last": end_id(items[-1][0]),
        "links": examples[::-1],
    }
    await create(store, job["output"], result)
    return {"state": "complete", "report": result}


async def run(store, now):
    # Hard function limit is 240s. Reclaim only expired leases, by exact ETag.
    try:
        head = await store.head_blob(LOCK)
    except store.BlobNotFoundError:
        head = None
    if head:
        if now - head.uploaded_at.timestamp() * 1000 < 300000:
            return {"state": "busy"}
        await store.delete_blob(LOCK, if_match=head.etag)
    try:
        lease = await create(store, "lease", {"nonce": secrets.token_hex(16)})
    except store.BlobError:
        await store.head_blob(LOCK)
        return {"state": "busy"}
    try:
        return await step(store, now)
    finally:
        await store.delete_blob(LOCK, if_match=lease.etag)
