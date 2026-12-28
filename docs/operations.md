# Health, recovery and authentication history

## Health

Open **Health** to inspect the current draft or disk configuration and the running service. Checks repeat every five minutes while the page is open. Use **Run checks** after a correction. Refresh the panel if another operator has changed the revision. **Go to field** opens the matching editor when the finding has a field path and the revision is current.

The validator runs against the candidate files. The directory check creates and immediately removes an empty temporary file. The latest local snapshot is verified on demand. A failed scheduled integrity check can also flag an older snapshot. Check **Backups** for details. An unavailable check requires investigation before relying on its result.

## Restart recovery

The panel records the pre-change snapshot before writing. An interrupted multi-file write uses the encrypted transaction journal to restore the previous files on startup. If all writes finished and the journal was removed, the new files can already be live. The panel records the restart request before contacting the control proxy. A missing outcome leaves the operation unresolved. Startup never resends the restart.

After startup and readiness, verification compares file owners, groups and modes with those immediately before restart, reads the managed files, checks the expected disk revision and probes directory writes. It also checks for another change in start time or increased restart count. These checks cover the verification window only.

Set these optional environment variables on the panel service to add integration probes to Health and post-restart verification.

| Variable | Example | Expected result |
| --- | --- | --- |
| `OIDC_DISCOVERY_URL` | `https://auth.example.org/.well-known/openid-configuration` | JSON with issuer, authorization endpoint and token endpoint. The issuer must match `ISSUER` when configured. |
| `APPLICATION_CHECK_URLS` | `https://wiki.example.org/health,https://files.example.org/health` | Each endpoint responds with HTTP 2xx to a GET. |

Use trusted URLs reachable from the panel without credentials or redirects. Each probe has four seconds. A failed probe leaves the deployment unconfirmed.

1. Open **Review recovery** and inspect the logs. If file access prevents loading the console, follow [Check file access after Apply](../DEPLOY.md#check-file-access-after-apply) and retry.
2. Use **Recheck readiness** to repeat verification without restarting the target. For an interruption before restart, compare the actual disk files with the intended revision. A fresh review and explicit restart may be needed.
3. To roll back, choose **Compare & restore**, inspect the pre-change snapshot and complete the normal review after the cooldown. The panel never automatically rolls back a completed publication.

## Insights and alerts

Historical collection is off by default. Set the following variables on the panel service and recreate it to enable collection. Counters are stored in the encrypted `insights` file on the state volume. The collector runs independently of the browser and the live log clear checkpoint.

| Variable | Default | Meaning |
| --- | --- | --- |
| `INSIGHTS_DAYS` | `0` | Use 1–90 days of hourly buckets. Setting zero stops collection and leaves existing history on disk. |
| `INSIGHTS_LABELS` | `false` | Set true to retain application domains and OIDC client IDs. Disabling labels removes them at the next collection. |
| `ALERT_WEBHOOK_FILE` | empty | Path inside the panel to a read-only secret containing a trusted webhook URL. Requires collection. |
| `ALERT_EVENTS` | all | Comma-separated subscriptions from `outage,config,deployment,drift,failures,backup`. |
| `ALERT_FAILURE_PERCENT` | `25` | Alert when the current UTC hour reaches this denied percentage among classified outcomes. |
| `ALERT_MIN_REQUESTS` | `20` | Minimum classified outcomes in the hour before evaluating the failure percentage. |

The collector samples roughly every 30 seconds. Availability counts successful readiness probes among known results. Log coverage counts minutes with at least one successful sample. Gaps include time before collection began. File collection starts with up to the latest 2 MiB, then advances from a saved byte offset in batches of up to 2 MiB or 10,000 complete records. Rotation and truncation can lose records. Docker collection uses the proxy's 3,000-line tail. A missing cursor indicates possible loss. For busy deployments prefer a mounted log file. Backfilled events can appear in periods without samples.

Outcome and reason classifications are estimates from log text. Undated events use collection time. Counters omit raw messages, usernames and IP fields. Treat application labels as sensitive. Up to 32 distinct labels per category per hour are tracked individually. The remaining labels count toward Other. Clear historical counters by stopping the panel and removing only the `insights` file from the state volume. Restarting collection can backfill the current log tail.

Alerts use a JSON webhook POST. For example, an event payload can be `{"content":"Authelia readiness failed.","events":["outage"]}`. Route this webhook through your notification service for other destinations. No configuration values or raw log events are sent. A failed delivery is retried after five minutes. Events of the same kind coalesce while pending. Failure-rate notifications fire at most once per UTC hour. Readiness alerts require a known failure. Check the last delivery result under **Insights**.
