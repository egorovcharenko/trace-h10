# SPDX-License-Identifier: AGPL-3.0-or-later
"""OpenHolter is the only source of ECG peaks and beat labels."""

import asyncio
import gzip
import json
import re
from collections import Counter, defaultdict
from datetime import datetime
from statistics import median

import numpy as np
from openholter import beats

from companion.analyze import breathing, decode, split_before, valid_segment

CACHE = "derived/openholter-day-v1.json"
HOUR = 3600000
DAY = 24 * HOUR
ID = re.compile(r"\d{13}-[a-f0-9]{20}\.json")


def end_id(key):
    return 9999999999999 - int(key[:13])


def candles(data):
    out = {}
    try:
        ref = datetime.fromisoformat(data["ECG"].strip().splitlines()[-1].split(";")[0])
    except ValueError:
        return []
    for row in data.get("HR", "").splitlines():
        try:
            stamp, v = row.split(";")[:2]
            bpm = int(v)
            offset = round((datetime.fromisoformat(stamp) - ref).total_seconds() * 1000)
        except (ValueError, TypeError):
            continue
        if abs(offset) > 120000 or not 1 <= bpm <= 255:
            continue
        t = data["end"] + offset
        k = t // 300000 * 300000
        a = out.setdefault(
            k,
            {
                "k": k,
                "first": t,
                "last": t,
                "open": bpm,
                "close": bpm,
                "low": bpm,
                "high": bpm,
                "peak": t,
            },
        )
        if t < a["first"]:
            a.update(first=t, open=bpm)
        if t >= a["last"]:
            a.update(last=t, close=bpm)
        if bpm > a["high"]:
            a.update(high=bpm, peak=t)
        a["low"] = min(a["low"], bpm)
    return sorted(out.values(), key=lambda a: a["k"])


def prepare(data):
    row = decode(data)
    key, end, ns, uv, _, xyz = row
    seconds = (ns[-1] - ns[0]) / 1e9
    belt = np.array(
        [int(x.split(";")[1]) for x in data.get("RR", "").splitlines() if x]
    )
    hist = Counter(int((v - 250) // 25) for v in belt if 250 <= v < 2000)
    extra = {"density": [v for i, n in sorted(hist.items()) for v in (i, min(n, 255))]}
    move = None
    quiet = False
    if seconds >= 30 and len(xyz) >= seconds * 15:
        motion = np.linalg.norm(np.diff(xyz, axis=0), axis=1)
        move = round(float(np.sqrt(np.mean(np.minimum(motion, 500) ** 2))))
        quiet = bool(move < 35 and np.max(motion) <= 240)
        g = xyz.mean(axis=0)
        mag = np.linalg.norm(g)
        if quiet and 875 <= mag <= 1125 and max(abs(g)) > 0.82 * mag:
            extra["pose"] = ["Upright", "Side", "Back" if g[2] > 0 else "Front"][
                np.argmax(abs(g))
            ]
    issues = []
    mask = np.zeros(len(ns), bool)
    gap = np.diff(ns, prepend=ns[0]) > 12000000
    spike = (abs(uv) > 5000) | (abs(np.diff(uv, prepend=uv[0])) > 2000)
    prev = -200
    for i in np.flatnonzero(gap | spike):
        mask[max(0, i - 65) : i + 66] = True
        if i - prev > 130:
            issues.append(
                {
                    "at": end - round((ns[-1] - ns[i]) / 1e6),
                    "kind": "Signal gap" if gap[i] else "Signal disturbance",
                    "detail": "ECG sample gap" if gap[i] else "Large ECG change",
                }
            )
        prev = i
    for i in range(0, len(uv) - 259, 260):
        if np.ptp(uv[i : i + 260]) < 40:
            mask[i : i + 260] = True
            if not i or not mask[i - 1]:
                issues.append(
                    {
                        "at": end - round((ns[-1] - ns[i]) / 1e6),
                        "kind": "Signal disturbance",
                        "detail": "Very little signal for two seconds",
                    }
                )
    f = {
        "move": move,
        "quiet": quiet,
        "usable": round((~mask).sum() / 130),
        "compared": 0,
        "assessed": 0,
    }
    info = {
        "id": key,
        "start": end - round(seconds * 1000),
        "end": end,
        "ecg": len(ns),
        "acc": len(xyz),
        "rr": len(belt),
        "hr": len(data.get("HR", "").splitlines()),
        "rates": candles(data),
        "features": f,
        "extra": extra,
        "issues": issues,
        "beats": 0,
        "detector": "OpenHolter",
    }
    return row, info, belt


def encode(v):
    a = v - np.mean(v)
    return np.rint(100 * a / max(np.linalg.norm(a), 1)).astype(int).tolist()


def classify(group):
    if not group:
        return
    origin = group[0][0][2][0]
    t = np.concatenate([(r[2] - origin) / 1e9 for r, _, _ in group])
    duration = float(t[-1]) + 1 / 130
    if duration < 2 * beats.EDGE_S:
        return
    hz = float(1 / np.median(np.diff(t)))
    if not 120 < hz < 140:
        raise ValueError("Unexpected sample rate")
    uv = np.concatenate([r[3] for r, _, _ in group])
    result = beats.classify_beats(t, uv, hz, duration)
    peaks = result.get("r_peaks", np.array([]))
    rates = []
    if len(peaks) >= 20:
        at = np.concatenate([(r[4] - origin) / 1e9 for r, _, _ in group])
        xyz = np.concatenate([r[5] for r, _, _ in group])
        at, indices = np.unique(at, return_index=True)
        good = (at >= 0) & (at < duration)
        _, base = beats.detect_r_peaks(t, uv, hz)
        rates = breathing(
            peaks,
            base[np.searchsorted(t, peaks)],
            result,
            at[good],
            xyz[indices[good]],
            duration,
        )
    run_starts = {r["start"]: r for r in result["runs"]}
    events = []
    last_pair = None
    for e in result["details"]:
        right = int(np.searchsorted(t, e["t"]))
        k = min(
            (max(0, right - 1), min(len(t) - 1, right)),
            key=lambda p: abs(t[p] - e["t"]),
        )
        kind = {"ves": "VES", "sves": "SVES"}.get(e["kind"], "Unclassified")
        name = ("Early beat · " if e["premature"] else "Shape only · ") + kind
        reason = f"OpenHolter · {e['rr_ms']} → {e['pause_ms']} ms · reference {e['ref_ms']} ms"
        evt = {
            "kind": name,
            "label": kind,
            "premature": bool(e["premature"]),
            "detail": reason,
        }
        if e.get("couplet"):
            if (
                last_pair is not None
                and abs(e["t"] - last_pair[0] - e["rr_ms"] / 1000) < 0.003
            ):
                last_pair[1]["pair"] = True
                last_pair[1]["detail"] += " · pair"
                last_pair = None
            else:
                last_pair = (e["t"], evt)
        if e["t"] in run_starts:
            run = run_starts[e["t"]]
            evt["sequence"] = int(run["beats"])
            evt["detail"] += f" · {run['beats']} beats at {run['rate_bpm']} bpm"
        events.append((k, evt))
    cursor = 0
    for row, info, belt in group:
        _, end, ns, *_ = row
        stop = cursor + len(ns)
        f = info["features"]
        a, b = t[cursor], t[stop - 1]
        f["assessed"] = float(
            round(max(0, min(b, duration - beats.EDGE_S) - max(a, beats.EDGE_S)), 2)
        )
        breaths = [
            r["rate"]
            for r in rates
            if r["quality"] == "good"
            and not r["moving"]
            and r["rate"] is not None
            and a <= r["t"] <= b
        ]
        if breaths and f["quiet"]:
            f["resp"] = round(float(np.median(breaths)), 1)
        idx = peaks[(peaks >= a) & (peaks <= b)]
        info["beats"] = len(idx)
        windows = [
            uv[p - 12 : p + 13]
            for p in np.searchsorted(t, idx)
            if 12 <= p < len(t) - 12
        ]
        ref = encode(np.median(windows, axis=0)) if len(windows) >= 12 else None
        f["compared"] = len(windows) if ref else 0
        for k, e in events:
            if cursor <= k < stop:
                e["at"] = end - round((b - t[k]) * 1000)
                if ref:
                    e.update(shape=encode(uv[k - 12 : k + 13]), reference=ref)
                info["issues"].append(e)
        if (
            f["quiet"]
            and not info["issues"]
            and 50 <= b - a <= 70
            and len(belt) >= 30
            and abs(len(belt) - len(idx)) <= 5
        ):
            mid = float(np.median(belt))
            ok = (belt > mid * 0.8) & (belt < mid * 1.2)
            diff = np.diff(belt)[ok[:-1] & ok[1:]]
            if (
                400 <= mid <= 1500
                and len(diff) >= 0.95 * (len(belt) - 1)
                and abs(np.median(np.diff(idx)) * 1000 - mid) < 35
            ):
                f.update(
                    rmssd=round(float(np.sqrt(np.mean(diff**2)))),
                    bpm=round(60000 / mid),
                )
                info["extra"]["sd"] = round(float(np.std(belt[ok], ddof=1)))
        cursor = stop


def summarize(rows):
    h = {
        k: 0
        for k in [
            "beats",
            "early",
            "pairs",
            "runs",
            "usable",
            "assessed",
            "shapeOnly",
            "ves",
            "sves",
            "unknown",
        ]
    }
    h["links"] = []
    rates = []
    for r in rows:
        h["beats"] += r["beats"]
        for k in ("usable", "assessed"):
            h[k] += r["features"][k]
        rates.extend(r["rates"])
        for e in r["issues"]:
            if "label" not in e:
                continue
            h["early" if e["premature"] else "shapeOnly"] += 1
            h[{"VES": "ves", "SVES": "sves"}.get(e["label"], "unknown")] += 1
            h["pairs"] += int(bool(e.get("pair")))
            h["runs"] += int(bool(e.get("sequence")))
            h["links"].append([e["at"], r["id"], e["kind"], e["detail"]])
    if rates:
        rates.sort(key=lambda x: x["first"])
        h["candle"] = [
            rates[0]["open"],
            rates[-1]["close"],
            min(x["low"] for x in rates),
            max(x["high"] for x in rates),
        ]
    for k in ["rmssd", "bpm", "resp"]:
        vals = [r["features"][k] for r in rows if k in r["features"]]
        h[k] = median(vals) if vals else None
        h[k + "N"] = len(vals)
    return h


async def update(store, now, backfill=False):
    try:
        old = await store.get_blob(CACHE, access="private")
        cache = json.loads(old.body)
    except store.BlobNotFoundError:
        cache = {"rows": [], "history": {}}
    seen = set()
    ids = []
    since = now - (32 * DAY if backfill else 25 * HOUR)
    async for b in store.query_blobs(prefix="v1/", page_size=1000):
        key = b.pathname[3:]
        if not ID.fullmatch(key):
            continue
        if end_id(key) < since:
            break
        if key[14:] in seen:
            continue
        seen.add(key[14:])
        ids.append(key)
    ids.reverse()
    saved = {r["id"]: r for r in cache["rows"]}
    missing = [i for i, k in enumerate(ids) if k not in saved or backfill]
    if not missing:
        return {"processed": 0}
    # Revisit the most recent edges and late arrivals with extra real context.
    targets = {j for i in missing for j in range(max(0, i - 2), min(len(ids), i + 3))}
    context = sorted(
        {j for i in targets for j in range(max(0, i - 3), min(len(ids), i + 4))}
    )

    async def fetch(i):
        key = ids[i]
        raw = (await store.get_blob("v1/" + key, access="private")).body
        if raw[:2] == b"\x1f\x8b":
            raw = gzip.decompress(raw)
        d = json.loads(raw)
        d["id"] = key
        return prepare(d)

    group = []
    last = -1
    for start in range(0, len(context), 10):
        batch = context[start : start + 10]
        for i, item in zip(batch, await asyncio.gather(*(fetch(j) for j in batch))):
            row, info, _ = item
            if i in targets:
                saved[ids[i]] = info
            if group and (
                i != last + 1
                or not valid_segment(row)
                or split_before([group[0][0], group[-1][0]], row)
            ):
                classify(group)
                group = []
            if valid_segment(row):
                group.append(item)
            last = i
    classify(group)
    buckets = defaultdict(list)
    for key in ids:
        r = saved[key]
        buckets[r["end"] // HOUR * HOUR].append(r)
    history = {k: v for k, v in cache["history"].items() if int(k) >= now - 32 * DAY}
    for h, rows in buckets.items():
        if h >= since or str(h) not in history:
            history[str(h)] = summarize(rows)
    current = [saved[k] for k in reversed(ids) if end_id(k) >= now - 25 * HOUR]
    payload = json.dumps(
        {"rows": current, "history": history, "at": now},
        allow_nan=False,
        separators=(",", ":"),
    ).encode()
    await store.put_blob(
        CACHE,
        payload,
        access="private",
        allow_overwrite=True,
        content_type="application/json",
        add_random_suffix=False,
        cache_control_max_age=60,
    )
    totals = {
        k: sum(h[k] for h in history.values())
        for k in [
            "early",
            "shapeOnly",
            "pairs",
            "runs",
            "ves",
            "sves",
            "unknown",
            "beats",
            "assessed",
        ]
    }
    return dict(processed=len(missing), uploads=len(ids), bytes=len(payload), **totals)
