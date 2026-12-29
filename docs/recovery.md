# Drafts, version history and disaster recovery

## Recover staged work

In **Pending changes**, preview undo or redo before confirming. The panel retains up to ten prior staged revisions per operator. A new edit clears redo. Undoing the first edit clears the draft and keeps redo available while the disk revision matches. Applying or discarding clears the history.

Choose **Ignore** beside a warning in **Pending changes** or preflight to collapse it in future reviews for your account in this browser. Expand **Ignored warnings** and choose **Unignore** to show it again. Checks still run. Critical findings and blockers always appear, and snapshot restores and independent approvals show all warnings.

If disk files change, open **Reconcile draft**. Review disk changes and staged edits against the encrypted original. The panel combines separate mapping edits, matches OIDC clients by unique ID and asks you to resolve competing changes. Concurrent edits to an ordered rule list require choosing one entire list. If both edits matter, stage one list and reapply the other changes in the rule editor. Inspect ordering, comments and formatting. Cancel to leave the draft intact. Confirming starts a new undo history based on current disk files. Run validation and normal review before applying.

Drafts created before the panel began saving original files cannot be reconciled automatically. Record the desired edits from YAML Studio, discard the stale draft and recreate the edits against the current files. Never copy masked tokens across sessions.

## Find a retained version

Open **Backups → Version history**. Filter by administrator, client ID, rule domain or setting. Summaries describe changes between retained versions, which can include edits outside the panel. Compare two snapshots or compare with disk for exact masked changes. Save a name and pin important snapshots to exclude them from local pruning. Change notes enter the audit log in plain text. Omit credentials and personal information.

**Restore one item** adds a missing client or replaces the complete matching client, including saved credentials. For a rule, choose where to insert it or which current rule to replace. Inspect the preview and stage the change. Verify rule order and application credentials, then review and apply. **Compare & restore** replaces the entire configuration through normal review.

## Schedule backups

Set the following environment variables on the panel service. Times are whole hours from 0 to 8760.

| Variable | Default | Effect |
| --- | --- | --- |
| `BACKUP_INTERVAL_HOURS` | `0` | Set a positive interval to enable automatic snapshots. A successful manual backup resets the interval. |
| `VERIFY_INTERVAL_HOURS` | `24` | Check all retained local snapshots periodically. Use `0` to disable periodic checks. |
| `KEEP` | `30` | Retain this many recent unpinned snapshots, including pre-apply snapshots. Pending recovery can protect one additional copy. |
| `BACKUP_DIR` | unset | Optional path inside the container for an external copy of each manual or scheduled snapshot. |

Mount an existing, private directory writable by the panel at `BACKUP_DIR` on independent storage. The panel writes an encrypted archive, reads it back and verifies it. Manage external retention and off-host integrity checks separately. The panel never deletes external copies. Keep a separate copy of the full state volume for drafts, audit records, recovery journals and other panel data.

The scheduler checks at startup and once per minute while the panel runs. **Backups** shows the last backup and local verification status. Investigate failures in **Audit Log** and check available space, mount ownership and key access. Use **Verify all** after fixing a problem.

## Restore an encrypted archive on a fresh installation

1. Choose **Encrypted archive** on a snapshot or retrieve an external archive. Store the original 32-byte storage key, encoded in hex, separately in secure escrow. **Redacted JSON** omits protected content and cannot restore a system.
2. On an isolated host, provision a fresh panel with an empty state volume and the escrowed key mounted as `KEY_FILE`. Keep the old state and its key intact. Configure the same `CONFIG_FILES` and `VALUES_FILES` in the same order. Supply readable, writable starter YAML mappings for each managed filename. Use a matching Authelia validator and a disposable target for the recovery rehearsal.
3. Restore external secrets and certificates from their own backups with the expected paths and ownership. Restore the user database or directory service separately. Restore the Authelia storage database with its matching encryption key and verify MFA registrations. Recover session storage separately or plan for users to sign in again.
4. Sign in as an administrator. Choose **Backups → Import archive**, select the encrypted JSON file (up to 15 MiB in the browser), then **Verify and preview**. Verification uses the mounted key, authenticated ciphertext, the ordered file set, per-file checksums and the complete revision. A failed check leaves disk and draft unchanged. Confirm the snapshot date and source independently to avoid restoring an unintended older version.
5. Inspect each masked file diff. Stage the archive, validate and review it, then confirm deployment. Verify readiness, file access, access rules, OIDC callbacks and a representative sign-in before directing traffic to the recovered service.
