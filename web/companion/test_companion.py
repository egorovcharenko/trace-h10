# SPDX-License-Identifier: AGPL-3.0-or-later
import json
import numpy as np
import analyze


def segment(k, gap=False):
    origin = k * 60
    ecg = []
    for i in range(7800):
        t = i / 130
        phase = (t % 0.8) - 0.35
        v = (
            1000
            * np.exp(-((phase / 0.018) ** 2))
            * (1 + 0.15 * np.sin(t * 2 * np.pi / 4))
        )
        ecg.append(
            f"s;{round((origin + t) * 1e9) + (500000000 if gap and i > 4000 else 0)};0;{round(v)}"
        )
    acc = [
        f"s;{round((origin + i / 25) * 1e9)};{round(15 * np.sin(i / 25 * 2 * np.pi / 4))};0;1000"
        for i in range(1500)
    ]
    return json.dumps(
        dict(
            id=str(k),
            end=1700000000000 + k * 60000,
            ECG="\n".join(ecg),
            ACC="\n".join(acc),
        )
    )


data = analyze.run([segment(0), segment(1), segment(2, True), segment(3)])
assert set(data) == {"0", "1", "3"}
assert 72 <= data["0"]["peaks"] <= 77
assert data["0"]["positions"][0] >= 57
assert "sleep" not in data["0"]
rt = np.cumsum(np.random.default_rng(23).uniform(0.74, 0.9, 4200))
assert len(analyze.stages(rt, 1700000000)) >= 110
print("Synthetic posture, peak timing, gap isolation and both SleepECG models passed")
