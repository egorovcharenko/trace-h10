# SPDX-License-Identifier: AGPL-3.0-or-later
"""Local companion. Standard input contains private uploads, output only derived summaries."""

import datetime as dt
import json
import sys
import os
from zoneinfo import ZoneInfo
import warnings
from functools import lru_cache

import numpy as np
import sleepecg
from openholter import beats, posture, respiration


@lru_cache
def model(name):
    return sleepecg.load_classifier(name, "SleepECG")


def stages(times, start):
    """Only retain epochs where both classifiers agree on wake versus sleep."""
    record = sleepecg.SleepRecord(
        heartbeat_times=times,
        sleep_stage_duration=30,
        recording_start_time=dt.datetime.fromtimestamp(
            start, ZoneInfo(os.environ.get("ECG_TIMEZONE", "UTC"))
        ).time(),
    )
    with warnings.catch_warnings():
        warnings.filterwarnings("ignore", message="HR analysis window too short.*")
        binary, three = [
            sleepecg.stage(model(name), record, "prob")
            for name in ("ws-gru-mesa", "wrn-gru-mesa")
        ]
    result = []
    # Bundled class order is undefined, sleep, wake and undefined, NREM, REM, wake.
    for i, (a, b) in enumerate(zip(binary, three)):
        label = None
        segment = times[(times >= i * 30) & (times < (i + 1) * 30)]
        if (
            len(segment) >= 15
            and np.max(np.diff(segment)) < 2.5
            and segment[-1] - segment[0] >= 25
        ):
            if a[2] >= 0.65 and b[3] >= 0.55:
                label = "Awake"
            elif a[1] >= 0.65 and b[3] <= 0.35:
                label = "NREM" if b[1] >= 0.65 else "REM" if b[2] >= 0.65 else "Sleep"
        result.append(label)
    return result


def decode(d):
    rows = [line.split(";") for line in d["ECG"].splitlines() if line]
    ns = np.array([int(r[1]) for r in rows], dtype=np.int64)
    uv = np.array([int(r[3]) for r in rows], dtype=float)
    acc = [r.split(";") for r in (d.get("ACC") or "").splitlines() if r]
    xyz = np.array([[int(x) for x in r[2:5]] for r in acc], dtype=float).reshape(-1, 3)
    stamps = np.array([int(r[1]) for r in acc], dtype=np.int64)
    return d["id"], d["end"], ns, uv, stamps, xyz


def analyze(group, result):
    if not group:
        return
    origin = group[0][2][0]
    times = np.concatenate([(r[2] - origin) / 1e9 for r in group])
    duration = times[-1] + 1 / 130
    if duration < 30:
        return
    hz = 1 / np.median(np.diff(times))
    if not 120 < hz < 140:
        return
    volts = np.concatenate([r[3] for r in group])
    at = np.concatenate([(r[4] - origin) / 1e9 for r in group])
    xyz = np.concatenate([r[5] for r in group])
    valid = (at >= 0) & (at < duration)
    at, xyz = at[valid], xyz[valid]
    if len(at):
        at, idx = np.unique(at, return_index=True)
        xyz = xyz[idx]
    sec = posture.per_second(at, xyz, duration)
    cal = posture.oriented(posture.default_calibration(), sec)
    classes = posture.classify_night(sec, cal)["cls"]
    peaks, baseline = beats.detect_r_peaks(times, volts, hz)
    if len(peaks) < 20:
        return
    rt = times[peaks]
    review = beats.classify_beats(times, volts, hz, duration)
    flags = np.array(review["events"])
    bad = np.zeros(len(rt), dtype=bool)
    if len(flags):
        bad[np.searchsorted(rt, flags - 0.002).clip(0, len(rt) - 1)] = True
    rr = np.r_[np.nan, np.diff(rt) * 1000]
    rr[(rr < 300) | (rr > 2000)] = np.nan
    tx, motion = respiration.acc_series(at, xyz)
    rates = respiration.estimate(
        rt, rr, np.abs(baseline[peaks]), bad, tx, motion, duration, win=55, step=30
    )
    start = group[0][1] / 1000 - (group[0][2][-1] - origin) / 1e9
    # Sleep models assume a sustained rest recording. Suppress short and upright-only sessions.
    sleep = (
        stages(rt, start)
        if duration >= 2700 and np.sum((classes >= 0) & (classes < 4)) >= 900
        else []
    )
    for key, end, ns, *_ in group:
        left, right = (ns[0] - origin) / 1e9, (ns[-1] - origin) / 1e9
        lo, hi = int(np.ceil(left)), int(right)
        pos = classes[lo:hi]
        mask = (rt >= left) & (rt <= right)
        n = int(mask.sum())
        entry = {"peaks": n, "positions": [int(np.sum(pos == j)) for j in range(6)]}
        matched = flags[(flags >= left) & (flags <= right)]
        entry["flags"] = [int(round(end - (right - v) * 1000)) for v in matched]
        breaths = [
            r["rate"]
            for r in rates
            if r["quality"] == "good"
            and not r["moving"]
            and r["rate"] is not None
            and left <= r["t"] <= right
        ]
        if breaths:
            entry["breathing"] = round(float(np.median(breaths)), 1)
        if len(pos) and n >= 15:
            step = []
            for j in range(
                max(0, int(left // 30) - 1), min(len(sleep), int(right // 30) + 1)
            ):
                if not sleep[j] or not left <= j * 30 + 15 < right:
                    continue
                epoch = classes[j * 30 : (j + 1) * 30]
                if len(epoch) < 30 or np.sum(epoch >= 0) < 25:
                    continue
                if sleep[j] != "Awake" and np.sum((epoch >= 0) & (epoch < 4)) < 24:
                    continue
                step.append([int(round(end - (right - j * 30) * 1000)), sleep[j]])
            if step:
                entry["sleep"] = step
        result[key] = entry


def valid_segment(row):
    ns = row[2]
    return (
        len(ns) >= 2 and np.max(np.diff(ns)) <= 100_000_000 and np.min(np.diff(ns)) > 0
    )


def split_before(group, row):
    prev = group[-1]
    ns = row[2]
    gap = (ns[0] - prev[2][-1]) / 1e9
    wall = (row[1] - prev[1]) / 1000 - (ns[-1] - ns[0]) / 1e9
    return (
        gap <= 0
        or gap > 0.10
        or abs(wall - gap) > 3
        or (ns[-1] - group[0][2][0]) > 10 * 3600e9
    )


def run(stream):
    group, result = [], {}
    for raw in stream:
        row = decode(json.loads(raw))
        if not valid_segment(row):
            analyze(group, result)
            group = []
            continue
        if group and split_before(group, row):
            analyze(group, result)
            group = []
        group.append(row)
    analyze(group, result)
    return result


if __name__ == "__main__":
    json.dump(run(sys.stdin), sys.stdout, allow_nan=False, separators=(",", ":"))
