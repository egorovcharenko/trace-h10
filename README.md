# H10 ECG

Record a Polar H10 on Android and review the last 24 hours or 30 days in a private dashboard. The phone uploads ECG (130 Hz), heart rate, beat intervals and motion about once a minute. [OpenHolter](https://github.com/JoonasFI/OpenHolter) is the only ECG beat classifier. The server checks for new data every five minutes, even with the dashboard closed. Each deployment supports one wearer and one Google account.

> **Experimental, for personal review only.** Flags can be wrong and recordings can have gaps. Never rely on this for diagnosis, treatment or emergency alerts.

## Install

You need Android 13+, a Polar H10, JDK 17, Android SDK 35 with ADB, Firebase and Vercel. The included [five-minute schedule](SETUP.md#schedule-reviews) requires Vercel Pro or an alternative scheduler. **Using a coding agent?** Give it [AGENTS.md](AGENTS.md) and ask it to install and verify your own instance.

1. [Configure Firebase and Vercel](SETUP.md#deploy-your-own-copy). Enable Google sign-in, deploy the `web/` directory with a **private** Blob store, set the [environment variables](web/.env.example) and authorize your dashboard domain in Firebase.
2. Connect your phone over USB, authorize debugging and run these commands from the repository root for a development install.

   ```sh
   cd android
   ./gradlew :app:assembleDebug
   adb install -r app/build/outputs/apk/debug/app-debug.apk
   ```

3. Open **H10 ECG**, save your HTTPS dashboard origin and upload key (`INGEST`), and allow Nearby devices and notifications. Use a [signed release](SETUP.md#install-and-connect) for ongoing use.

## Record and review

- **Wear the strap and tap Connect.** A single visible H10 connects automatically. Choose by ID if several appear. Recording starts on connection. The app tries to reconnect after dropouts.
- **Lock the phone and check the dashboard.** Sign in with your configured Google account. Check **Synced** after two minutes. **Reviewed through** advances after the next review. Keep the phone within Bluetooth range. Tap **Pause** to stop.
- **Run full analysis** opens a separate OpenHolter report for all stored ECG. Leave the tab open or press the button again to resume. Recording and scheduled review continue. [How it works](web/companion/README.md#historical-review)
- **Select a marker** to inspect 5, 10 or 30 seconds of ECG. Use the **Movement** graph to compare a spike with motion. Choose **Back to latest** to resume following new data. The dashboard refreshes every minute.

The 24-hour heart rate chart uses strap readings. Each candle shows the first and last rates over five minutes (15 on narrow screens). The thin line spans the low and high. Select a candle to open the ECG near the highest reading. Gaps mean no readings were available for that interval.

**Sleep** shows estimated stages as a stepped line. Select a point to open its ECG. Non-REM includes both light and deep sleep. A dashed line marks sleep without a reliable stage. Striped gold marks time awaiting the daily sleep job. Blue-gray marks unclassified time.

**[Recovery](docs/rest.png)** shows RR density, movement, position and breathing. Expand **Recovery details** for secondary statistics. **Measure interval** places two calipers. The [scheduled Python review](web/companion/README.md) runs on Vercel.

Open **[Daily report](docs/report.png)** for early flags, separate shape-only flags, short sequences, quiet heart rate and HRV. Select a shape to compare an example with its local waveform template. [Methods and limits](SETUP.md#daily-report)

Choose **[30d](docs/month.png)** to see daily heart rate candles, early flags, quiet HRV or recording time. Select a day with an orange dot to open its ECG strips. [Monthly coverage](SETUP.md#monthly-view)

![Synthetic 24-hour timeline and selected ECG strip](docs/overview.png)

[See a synthetic motion example](docs/motion.png) · [How flags work](SETUP.md#how-review-works) · [Privacy and retention](SECURITY.md) · [Android and Node license](LICENSE) · [Python license](web/companion/LICENSE)

The phone buffers up to 100 compressed uploads in memory. Closing the process loses them. Your backend stores readable data beyond 24 hours until you delete it. Screenshots use synthetic signals only. Independent project, unaffiliated with Polar.
