# H10 ECG installation and reference

## Deploy your own copy

Requirements include a Polar H10, Android 13 or newer with Bluetooth LE, Android Studio with JDK 17 and Android SDK 35, a Firebase web app and a Vercel account with private Blob storage. The web build uses Node.js 22 or newer. Choose a [scheduler](#schedule-reviews) before your first deployment.

1. Fork this project. Create a dedicated [Firebase project](https://console.firebase.google.com/) and register a web app. Under Authentication, enable Google as a sign-in provider. Keep the web configuration handy.
2. Import your fork into Vercel with **web** as the root directory and **Other** as the framework. The build command and public output directory are in [vercel.json](web/vercel.json). Set the variables below for Production. Do not give untrusted pull request previews production credentials.
3. Connect a new **private** Vercel Blob store to that production project. Confirm the token is available. Redeploy after changing any environment variable.
4. Add your stable production hostname under Firebase Authentication → Settings → Authorized domains. Enter only the hostname. Visit the HTTPS dashboard and sign in with your designated account. An empty timeline is expected before the first upload.
5. Build and provision Android as described below. Do not point the uploader at an instance you do not control.

| Variable | Value |
| --- | --- |
| FIREBASE_PROJECT_ID | Firebase web configuration field projectId |
| FIREBASE_API_KEY | Firebase web configuration field apiKey |
| FIREBASE_APP_ID | Firebase web configuration field appId |
| OWNER_EMAIL | Exact verified email returned by Google for the one permitted viewer |
| INGEST | A fresh secret consisting of 64 lowercase hexadecimal characters. Generate with `openssl rand -hex 32` and store it in a password manager |
| CRON_SECRET | Generate a second independent value with `openssl rand -hex 32` for the review job. Never reuse the upload key. |
| BLOB_READ_WRITE_TOKEN | Server credential supplied by the private Blob connection |

Optionally set `ECG_TIMEZONE` to your IANA zone for the sleep models. The first three variables appear in the browser bundle. Keep the others server-side. Only the upload secret goes into the Android app. Never put a storage token or Firebase service-account key on the phone.

## Schedule reviews

The included [Vercel configuration](web/vercel.json) calls `GET /api/review` every five minutes in production. Set `CRON_SECRET` before deploying. Vercel sends it automatically. This schedule needs [Pro or higher](https://vercel.com/docs/cron-jobs/usage-and-pricing).

A second job runs `GET /api/overnight` at 17:12 UTC with the same scheduler authorization. It runs the [Python companion](web/companion/README.md) once a day. Adjust its UTC schedule separately. Confirm the authenticated job completes and unauthenticated requests to the job and `/api/data?view=companion` return 401.

On Hobby, remove the top-level `crons` property before deploying. Use a trusted scheduler you control to call the same HTTPS endpoint every five minutes with the header `Authorization: Bearer <CRON_SECRET>`. Store the secret in the scheduler’s secret manager. If using extended analysis, also schedule the overnight endpoint once daily. Use only one scheduler. Without one, uploads continue but new recordings stay unreviewed.

**Upgrading from 1.0** — Keep the existing private store, viewer and upload key. Add the new secret and scheduler, redeploy, then check the job returns HTTP 200. An unauthenticated request must return 401. Pause the phone and let pending uploads finish before updating the APK with the original signing key.

## Install and connect

Open [android](android/) in Android Studio and run the app on your phone, or use the included Gradle wrapper.

```sh
cd android
./gradlew :app:assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

For long-term use, build a signed release in Android Studio and keep your signing key outside the repository. Use a debug build only for development.

1. Wear your strap and close competing sensor apps. On first setup, make sure only your own active H10 is nearby. H10 ECG can select a sole visible H10 automatically.
2. Launch **H10 ECG**. Enter your dashboard's HTTPS origin, such as `https://your-project.vercel.app`, and the upload secret. Save and tap **Connect**. Allow Nearby devices and notifications. If multiple H10s appear, choose your strap by its printed ID.
3. Wait for **Recording** and verify that the upload timestamp advances. Check the dashboard after one or two minutes. If your phone restricts background work, set the app's battery setting to Unrestricted.
4. Keep Bluetooth on. The foreground service remembers the selected device, attempts to reconnect after a dropout and requests startup after reboot when enabled. A force-stop requires reopening the app. **Pause** stops acquisition and attempts to deliver pending samples. To change straps, pause and re-save server settings.

## What is recorded

| Stream | Format |
| --- | --- |
| ECG | Nominal 130 Hz, signed microvolts |
| Acceleration | 25 Hz, three signed axes in mg, ±2 g |
| HR and RR | Heart rate in beats per minute and reported beat intervals in milliseconds |

The service reconstructs within-packet timing from sensor timestamps and maps it to the phone clock. Clock drift and Bluetooth latency affect absolute times. It supports the H10's uncompressed frame formats. Firmware differences and competing Bluetooth clients can interrupt acquisition.

The phone batches about one minute at a time in memory. It writes no ECG files. It compresses each batch once and keeps up to 100 pending uploads in RAM, usually about 100 minutes. Short segments reduce that time. A successful upload clears its batch. Overflow discards the oldest pending batch. Power loss or process death loses unsent samples. The strap cannot backfill a missing ECG stream. A successful short test does not guarantee overnight coverage.

## How review works

Every five minutes a Python function checks the last 25 hours for new segments. It reads nearby uploads to restore context and updates the recent edges. With no new recordings it skips raw reads, analysis and summary writes. The scheduled check still uses function and storage requests.

The dashboard reads saved summaries every minute. **Synced** tracks the latest upload. **Reviewed through** shows the newest analyzed segment. Earlier gaps are still possible. If **Review pending** persists, check the scheduler and function logs. Refreshing the page does not start analysis.

[OpenHolter](https://github.com/JoonasFI/OpenHolter) provides all ECG beat detection and classification. It analyzes adjacent uploads together and excludes the first and last minute of each continuous analysis window. A gap can start a new window. The latest minute may gain flags when more ECG arrives. The assessed duration excludes those edges but may still contain noise. A short recording may have no assessed beats.

Early flags require OpenHolter’s premature label. Shape-only flags are counted separately. VES and SVES are tentative ventricular and supraventricular labels. The strap’s RR and motion data provide context. Noise, missed beats and changes in the available context can change the results. These flags have no validated diagnostic accuracy for the H10.

### Manual review

Choose **Run full analysis** for an independent archive report. Existing deployments need no new credentials. Check that signed-out GET and POST requests to `/api/data?view=full` and POST requests to `/api/full` return 401. Use the [historical review guide](web/companion/README.md#historical-review) for resuming a run and estimating storage use.

## Daily report

Expand **Daily report** under the chart. The rolling window includes uploads ending in the last 24 hours. Counts cover recorded segments only. An early flag rate is the number of early flags divided by detected beats. Never interpret it as clinical ectopic burden. The detector can miss events, especially across upload boundaries.

- Each segment with enough peaks gets a median template using 25-sample ECG windows. Shapes are normalized and compared with up to two samples of alignment error. Correlation of 0.94 or higher groups examples for navigation only. Select a group to compare a flagged shape in orange with its teal template.
- Pairs and sequences group existing OpenHolter flags. They add no extra beats to the totals and cannot diagnose ventricular tachycardia.
- Quiet HR and RMSSD use medians of qualifying 50–70 second segments with little motion, matching median timing and no flagged events. RMSSD uses adjacent strap RR differences after excluding outliers. Midnight to 6 am follows the browser clock. Low movement can include wakefulness. After movement, HR change uses consecutive active and quiet segments with a starting rate of at least 100 bpm and readings about a minute apart.
- Experimental breathing estimates require agreement across multiple signals in OpenHolter. A dash means insufficient evidence.
- The baseline uses the previous 30 nonoverlapping 24-hour periods ending before the current window, aligned to the hour. Each needs at least one usable hour. Each quiet measure requires five qualifying segments. The comparison uses the median of at least three eligible days, using hourly medians for quiet measures within each prior day. Recording schedules and movement can bias comparisons.
- On upgrade the new review cache starts from the latest 25 hours. Each successful update keeps hourly aggregates for roughly 32 days. Raw recordings and older cache versions remain until deleted. See [historical review](web/companion/README.md#historical-review) to review the entire archive separately.

![Synthetic report and waveform comparison](docs/report.png)

### Monthly view

Choose **30d** to compare heart rate, daily early-beat counts and quiet HRV on aligned graphs. Hover or tap a date for values and recording time. The graphs cover today and the preceding 29 calendar dates in the browser’s time zone. Choose **24h** to return to the rolling timeline. The active view refreshes every minute. The monthly view reads private hourly summaries. It fetches a raw upload only when you open a strip.

The summary adds early flags, pairs and sequences across recorded dates. The flag rate divides total early flags by all detected beats. Monthly quiet HRV is the median of qualifying daily RMSSD values, giving each day equal weight and skipping missing values. Compare usable time before comparing counts. Choose **Early flags · count** for daily totals, or select a date in **Recorded days** to review strips.

Each day combines hours according to the start of their UTC hour in local time. This approximates midnight in time zones with fractional offsets. Candles use the first, last, lowest and highest strap readings. Quiet HR and HRV use medians of hourly medians with at least five qualifying segments per day. A dash means the measure is unavailable. Partial days can have very different recording coverage.

Orange dots mark days with OpenHolter flags. Select a day to see all linked flags, including shape-only examples. Each strip displays one upload and may end at an upload boundary.

![Synthetic 30-day chart with a selected day and review link](docs/month.png)

## Data and costs

The upload endpoint accepts the phone's bearer credential. Reads require a verified Google sign-in for the configured account. The backend can read the data. This is not end-to-end encryption. Raw uploads have no automatic expiration. Storage can grow indefinitely. The 24-hour view **does not delete older data**. Manage retention, access and usage charges yourself. See [security and privacy](SECURITY.md) before recording.

## Development

```sh
cd android
./gradlew :app:testDebugUnitTest :app:lintDebug :app:assembleDebug
cd ../web
npm ci
FIREBASE_PROJECT_ID=example-h10-ecg FIREBASE_API_KEY=demo-only FIREBASE_APP_ID=demo-only npm run build
npm test
npx playwright install chromium
npm run screenshots
```

Also run the [Python checks](web/companion/README.md#synthetic-checks).
The placeholder configuration only supports build and test runs. Screenshots use offline browser routing and generated signals. The tests cover binary sample decoding, URL validation, malformed uploads, absent credentials, model execution, synthetic signals and dashboard interactions. Test with your own hardware before relying on data collection. Never attach real ECG data, API keys or account screenshots to a public issue.

Independent project. No affiliation with or endorsement by Polar, Google or Vercel. The Android app and Node dashboard use the [MIT license](LICENSE). The [Python companion and handlers](web/companion/README.md) use AGPL-3.0-or-later. The Gradle wrapper retains its separate license.

## Read the timeline

The 24-hour heart rate chart uses strap readings. Each candle shows the first and last rates over five minutes (15 on narrow screens). The thin line spans the low and high. Select a candle to open the ECG near the highest reading. Gaps mean no readings were available for that interval.

Teal shows reviewed recordings. A pending tick marks the latest upload awaiting beat review. The recovery graphs appear automatically. On the sleep graph, striped gold means sleep analysis is pending, blue-gray means the models gave no label after processing and pale gray means no reviewed ECG. Click a stage to see the corresponding ECG. Non-REM combines light and deep sleep. The dashed unstaged line shows estimated sleep where the model could not distinguish REM from non-REM. Select **Latest night** to focus the sleep and recovery graphs on 8 pm through 10 am within the rolling day. Sleep estimates refresh separately from manual archive reports. Gray means there is no reviewed data. Select an orange beat marker or a blue signal marker to center a strip on that instant. The timeline updates every minute. A strip you select stays in place until you choose **Back to latest**.

![Synthetic 24-hour dashboard with a selected early beat and a ten-second ECG strip](docs/overview.png)

Switch between 5, 10 and 30 seconds. Drag the slider to inspect adjacent beats. See **Movement** to compare the waveform with the strap's accelerometer. Motion near a spike can help explain a recording artifact but cannot establish its cause.

![Synthetic five-second spike and aligned three-axis motion trace](docs/motion.png)

Both images are screenshots of the dashboard rendered with **synthetic fixtures and illustrative flags**. They contain no personal recordings and demonstrate the interface only.
