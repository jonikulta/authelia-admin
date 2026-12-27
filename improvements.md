# Top 6 improvements for the Authelia Admin Panel

These proposals are ranked by how many people a problem can affect and how hard it is to recover. The ranking reflects a review of the panel's workflows and does not estimate incident frequency.

## 1. Show who would lose or gain access before applying a change

The [rule simulator](admin/ui/editors.js) checks one request at a time against the draft. A valid rule reorder can still change access for an entire group because the [first matching rule wins](admin/server/config.js). Operators have to remember which requests to retest and what each result used to be.

Let operators save representative requests with an expected policy. During review, run each request against both the configuration on disk and the proposed configuration. Show changed outcomes first, with the matching rule or default policy on each side. Flag unsupported cases as inconclusive and label results as simulations.

**Success check** — Move a broad deny rule above a staff exception. Before restart, review shows that the staff request changed from `two_factor` to `deny`, identifies the rule that now wins, and shows that a guest request still gets `deny`.

## 2. Guide recovery when a restart cannot be confirmed

The [apply flow](admin/server/main.js) can write the new configuration and clear the draft before readiness is confirmed. The [error dialog](admin/ui/main.js) offers “Reload status.” During a sign-in outage, operators must work out what changed and find the right backup themselves.

Keep a recovery view available after reload. Show whether files were written, the latest readiness result, recent redacted logs, and the remaining restart cooldown. If files changed, link directly to **Compare & restore** for the [snapshot taken immediately before that write](admin/server/store.js). Keep the existing review and confirmation steps. A slow startup can still succeed, so offer a readiness recheck before rollback.

**Success check** — Simulate a readiness timeout after a write. After reload, the operator can recheck service health without restarting or open the exact pre-change diff without searching backups by timestamp.

## 3. Preserve staged work when the configuration changes on disk

When another operator publishes first, the [panel flags the draft as stale](admin/ui/main.js) and the [server blocks editing and review](admin/server/main.js). Even unrelated changes can force someone to copy edits out of YAML Studio and recreate them.

Offer **Reconcile draft**. Retain the original configuration with the encrypted draft so the panel can compare it with both the draft and current disk contents. Preview independent edits together. Require explicit choices for conflicting edits and ambiguous rule ordering, keep secrets masked, and preserve the original draft until the operator accepts the result. Run normal validation and review again before publication.

**Success check** — One operator edits an OIDC callback while another publishes a theme change. Reconciliation keeps both edits. If both changed the same callback, the panel asks which value to keep and lets the operator cancel without losing work.

## 4. Setup Wizard

Before the first start, operators must [match the panel to an existing Authelia instance](DEPLOY.md). A wrong container name or configuration path can be hard to spot when copying values into `.env`.

Offer a terminal-based **Setup Wizard** that runs before the panel starts. Prompt for the target container and configuration directory, check file permissions, and compare the validator version with the running instance. Preview changes to `.env` and save them only after confirmation. Then guide the operator through initialization and the first readiness check.

**Success check** — Enter a configuration directory that lacks `configuration.yml`. The wizard shows the path it checked and lets the operator correct it without re-entering the target. After confirmation and startup, the operator can verify that the panel reports the intended instance as ready.

## 5. Undo the last staged change

In [YAML Studio](ui/editors.js), **Revert to disk** discards every staged change across all managed files. An operator who moves the wrong rule has to reconstruct its previous position by hand to keep earlier edits.

Offer **Undo last change** in the pending changes view. Show a masked preview of what undo will reverse. Keep the previous draft encrypted and check that the draft and disk revisions still match the preview before restoring it.

**Success check** — Stage an OIDC callback change, then move an access rule. Undo the move. The rules return to their original order and the pending diff shows only the callback change.

## 6. Jump from a validation error to the affected field

The [preflight dialog](ui/main.js) lists findings above the file diffs. When a check flags a callback, the operator has to close the dialog and find the right client in the inventory.

Add **Go to field** to findings that the [configuration checks](server/config.js) can tie to a specific setting. Open the matching form and focus the field, or highlight the key in YAML Studio if the setting has no form. Let the operator rerun preflight after staging the fix.

**Success check** — Stage a client with the authorization code grant and no redirect URI. From the blocking finding, open that client's redirect URI field, add a valid callback and stage the fix. Rerunning preflight clears the finding.
