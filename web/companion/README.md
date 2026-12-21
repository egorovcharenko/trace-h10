# Extended analysis

The scheduled [Python handler](../api/overnight.py) runs separately from the Node dashboard. It reads the rolling private review, fetches the corresponding raw uploads directly from the same Blob store and writes a derived report at `derived/companion-v1.json`. No remote inference service or desktop process is needed. The report is replaced after each successful analysis. The dashboard joins results by upload ID and shows only the rolling day.

## Schedule and performance

Set `ECG_TIMEZONE` to an IANA zone such as `Europe/Berlin` for the recording time feature. The default is UTC. Set the second cron in [vercel.json](../vercel.json) to a UTC time after your usual wake time. The example runs at 17:12 UTC. Scheduling and the model time zone are independent. A fixed UTC cron shifts relative to local daylight saving time.

Use `vercel crons run /api/overnight` for a manual run after deploying. No recent reviewed rows or an unchanged list of uploads skips raw reads. A changed window reprocesses its whole reviewed span for context. With one upload per minute this can mean about 1,440 private reads for a full day, in addition to compute. The function has a 300-second budget. Monitor runtime, errors and usage for your plan. An unsuccessful run leaves the prior report in place. To disable this job remove only its cron entry. Keep Python installed for the five-minute review.

## Method and limitations

- [OpenHolter](https://github.com/JoonasFI/OpenHolter) supplies actual R-peak detection, classification, posture and breathing modules. Analysis uses sensor nanoseconds and splits at gaps, clock discontinuities and a ten-hour processing limit. An upload with an internal ECG gap above 100 ms is excluded from this companion. Positions use default orientation with a flip check. No personal calibration. A shifted strap can change the classification.
- The [review job](../api/review.py) uses only OpenHolter beat labels. It stores derived results privately at `derived/openholter-day-v1.json`. SleepECG estimates sleep only. Breathing estimates use high-quality windows with multiple agreeing sources and no detected movement.
- [SleepECG](https://sleepecg.readthedocs.io/en/stable/classification/) provides the bundled ws-gru-mesa and wrn-gru-mesa classifiers. We use their NumPy inference path. The record needs 45 continuous minutes and at least 15 minutes of estimated lying posture. Only 30-second epochs with adequate beat and posture coverage and agreement on sleep versus wake are shown. Stage labels need additional confidence. Missing epochs remain unknown. No age or sex is assumed. These filters are experimental. This system has not been clinically validated for H10 recordings.
- The five-minute dashboard pipeline separately calculates 25 ms RR histogram bins from strap intervals of 250 to under 2,000 ms. Short-window RR deviation is the sample standard deviation of filtered intervals, not a full-day clinical SDNN measurement. Quiet segments can include awake time. The after-movement graph uses strap readings within five seconds of one and two minutes after a high-motion upload ends. It cannot identify the exact end of exercise.

## Historical review

Sign in and choose **Run full analysis** from either time range. This produces a separate OpenHolter report across all retained uploads, including recordings older than 30 days. It leaves live summaries, recordings and the overnight schedule alone. The dashboard loads the latest completed report and links up to 100 recent flags. The report counts all flags. Different amounts of surrounding ECG can change classifications relative to live review.

Each run freezes the upload list and storage versions. New uploads are included on the next fresh run. The browser requests one batch at a time. Keep the tab open to finish automatically. If interrupted, press the button again to resume. Unfinished lists expire after a day. A timed-out worker may hold its lease for up to five minutes. A changed recording stops publication so a retry can take a new snapshot.

The worker scores up to 480 uploads per request with up to five extra uploads on either side for context. The report counts only the central uploads. Unchanged batches are reused. Repeated requests with identical inputs reuse the completed report. New private manifests, batch results and completed reports accumulate under `derived/full-v1/`. They consume storage. A first run reads the archive and can incur significant compute and request costs. Change the version prefix in both the Python worker and Node reader when changing classification rules.

## Synthetic checks

From the web directory, create a Python 3.13 virtual environment and install [the pinned sources](../requirements.txt). Run these commands with that environment active.

```sh
python -m pip install -r requirements.txt
python -B companion/test_companion.py
python -B -m unittest discover -s test -p '*.py'
```

## Licensing

This companion, its Python handlers and Python tests are distributed under [AGPL-3.0-or-later](LICENSE). The dependencies are installed from the commits in [requirements.txt](../requirements.txt). OpenHolter uses AGPL-3.0-or-later and SleepECG uses BSD-3-Clause. Preserve notices and make corresponding source available to users of any modified network deployment. The separate Android and Node applications retain their own license.
