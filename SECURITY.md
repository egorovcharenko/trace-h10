# Security and privacy

Each deployment is a single-user system. Use a dedicated private Blob store and a stable HTTPS origin. The web app requests Google identity through Firebase. The API verifies token signature, expiration, issuer, audience, sign-in provider, verified email and the configured owner. Access tokens already issued can remain usable until expiry. Protect the owner's Google account with multifactor authentication.

The Android uploader uses a separate bearer credential. Android Keystore protects its local encrypted copy. The app also retains the server origin, sensor address and connection preference. The credential authorizes writes. Anyone with it can inject data or incur storage costs. Rotate it on suspected exposure. Change INGEST, redeploy and provision the phone again. Pause first. A force-stop discards pending samples if a bad credential prevents the queue draining. Old deployments may retain old credentials. Protect or remove them when rotating.

The scheduler uses its own `CRON_SECRET`. Keep it separate from the upload key. The review endpoint returns counts only. A leaked scheduler credential can trigger processing and incur charges. Rotate it in production and redeploy if exposed.

Only the Google owner can read the latest full report or request a short-lived manual analysis ticket. The browser sends this one-minute bearer ticket in a header to the worker. Never log or share it. The worker only creates private report objects and removes its own temporary coordination lock using a version check. Manual results follow the same retention policy as other derived data.

Use HTTPS, restrict administrative access, disable public blob access and keep production secrets away from preview builds. The backend and hosting provider process readable health data. Platform access logs may retain request metadata. No automatic retention period is configured. To erase data in a dedicated store, stop uploads and delete both raw v1/ objects and derived/ summaries using the provider's storage controls. Verify provider retention and backup behavior separately.

Do not collect another person's data without authorization. Keep credentials, sensor IDs, traces and personal screenshots out of commits, issue reports and build logs. For a vulnerability, use GitHub private vulnerability reporting when available. Otherwise open a minimal issue asking for a private contact without including sensitive details.
