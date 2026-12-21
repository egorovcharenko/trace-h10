# Installing H10 ECG for one wearer

Follow [SETUP.md](SETUP.md) for exact settings and [SECURITY.md](SECURITY.md) for data handling. Keep the user's existing recorder running until they are ready to switch.

1. **Check the targets.** Confirm the intended Android device with `adb devices -l`, the deployment account and the single Google viewer. Use Node 22+, JDK 17 and Android SDK 35. Use the Gradle wrapper in `android/`.
2. **Test locally.** Run the [development checks](SETUP.md#development) using placeholder Firebase settings. Use only synthetic data for tests and screenshots. Never commit credentials, private URLs, device IDs, recordings or personal screenshots.
3. **Provision the backend first.** Get authorization before deploying or sending health data. Use a dedicated Firebase web app with Google sign-in and a Vercel project rooted at `web/`. Connect private Blob storage. Set all six [variables](web/.env.example) in production and authorize the stable hostname in Firebase. Keep secrets out of chat, logs and command arguments.
4. **Check access.** An unauthenticated GET to `/api/data?view=day` must return 401. Confirm the configured owner can sign in and load the timeline. Stop before recording if access checks fail.
5. **Install and pair.** Follow the [Android instructions](SETUP.md#install-and-connect). Never uninstall to resolve a signing conflict without approval. Have the wearer enter the HTTPS origin and upload key in the app. Only the intended strap should be active for automatic pairing. Tap Connect and grant permissions.
6. **Verify the full path.** Confirm the upload time advances with the screen locked for at least two minutes. Check fresh ECG and motion data in the dashboard, inspect a strip and confirm the timeline refreshes. If data stalls, check Bluetooth range, competing apps, battery restrictions, network and upload authorization. Avoid force-stopping with pending batches.
7. **Report evidence.** Distinguish local tests from actual device and deployment checks. Report any gaps and leave recording in the requested state. A brief test cannot establish overnight reliability. Treat flags as review prompts only.
