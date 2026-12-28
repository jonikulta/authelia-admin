# Authelia Admin Panel

A separate Compose project for one Authelia installation. Start with [deployment and recovery](DEPLOY.md). The existing Authelia service owns the runtime database, users, sessions and signing keys. The panel manages explicitly named configuration files and requests a restart of one target.

## Screenshots

These screenshots use fictional applications and simulated sign-in events. Select an image to view it at 1920 × 1080.

[![Overview showing instance health, 24 hours of authentication activity and favorite applications](docs/screenshots/overview.png)](docs/screenshots/overview.png)

| OIDC Clients | Access Control | Live Logs |
| --- | --- | --- |
| [![Registered clients, redirect URIs and PKCE requirements](docs/screenshots/oidc-clients.png)](docs/screenshots/oidc-clients.png) | [![A simulated wiki request matching a two-factor rule](docs/screenshots/access-simulation.png)](docs/screenshots/access-simulation.png) | [![Expanded authentication event with links to candidate rules and client diagnostics](docs/screenshots/live-logs.png)](docs/screenshots/live-logs.png) |

## Run the public images

The [panel image](https://hub.docker.com/r/jonikulta/authelia-admin/tags) supports Linux on AMD64 and ARM64 and currently bundles the Authelia 4.39.28 validator. The validator must match your running Authelia release. For another version, see [Match the target](DEPLOY.md#match-the-target).

Create or edit `.env` in the project root and set these entries for both Compose services.

```dotenv
AUTHELIA_ADMIN_IMAGE=jonikulta/authelia-admin:latest
AUTHELIA_CONTROL_IMAGE=jonikulta/authelia-control:latest
PANEL_PULL_POLICY=never
```

On the Docker host with Node.js 22, pull both images before running the [Setup Wizard](DEPLOY.md#setup-wizard). The wizard checks the panel validator against your running Authelia instance and previews the Compose settings before saving.

```sh
docker pull jonikulta/authelia-admin:latest
docker pull jonikulta/authelia-control:latest
./setup.js
```

**Before your first production apply**, [check file access after an Authelia restart](DEPLOY.md#check-file-access-after-apply). The wizard checks current permissions. A restart can change ownership and leave the console unable to read the configuration even when Authelia is healthy.

The [control image](https://hub.docker.com/r/jonikulta/authelia-control/tags) starts the proxy on port 8081 on a private network. Only the control container mounts the Docker socket. To pin the current release, replace `latest` with `0.2.3` for both images in the pull commands and `.env`.

See the [example Compose file](examples/docker-compose.example.yml) for a deployment that pulls both images on every `docker compose up`. Follow the [example instructions](DEPLOY.md#example-compose-deployment) to connect it to an existing Authelia container.

## Build and distribute

Build both images from the project root. For a local deployment, set `AUTHELIA_ADMIN_IMAGE=authelia-admin:0.2.3`, `AUTHELIA_CONTROL_IMAGE=authelia-control:0.2.3` and `PANEL_PULL_POLICY=never` in `.env`.

```sh
docker build --target panel -t authelia-admin:0.2.3 .
docker build --target control -t authelia-control:0.2.3 .
```

To publish a release, sign in to a Docker Hub namespace you control. Check that the pinned validator matches the supported Authelia release. Include the `latest` tags when promoting the release.

```sh
export NAMESPACE=jonikulta
export VERSION=0.2.3
docker buildx build --platform linux/amd64,linux/arm64 --target panel --build-arg ADMIN_VERSION="$VERSION" \
  -t "$NAMESPACE/authelia-admin:$VERSION" -t "$NAMESPACE/authelia-admin:latest" --push .
docker buildx build --platform linux/amd64,linux/arm64 --target control --build-arg ADMIN_VERSION="$VERSION" \
  -t "$NAMESPACE/authelia-control:$VERSION" -t "$NAMESPACE/authelia-control:latest" --push .
```

## Repository

| Path | Responsibility |
| --- | --- |
| `compose.yml`, `Dockerfile` | Separate non-root panel and control images. The panel includes the validator and frontend assets. |
| `server/main.js` | HTTP API, trusted peer and local sessions, CSRF, per-operator drafts, review and restart orchestration. |
| `server/config.js` | YAML documents, credential markers, Authelia CLI validation, rule simulation and risk checks. |
| `server/store.js` | Encrypted state, retention, recovery journal and audit chain. |
| `server/proxy.js`, `server/runtime.js` | Target-specific control, readiness, bounded log ingestion and event parsing. |
| `ui/main.js`, `ui/editors.js` | Navigation, monitoring, snapshots, diff, structured forms and CodeMirror YAML editing. |
| `test/` | File, risk, API, lifecycle and browser tests with disposable fixtures. |

Node 22 runs both processes. The proxy uses only built-in HTTP and crypto APIs. The application uses the same YAML document library on both sides, so a client or rule can switch between a form and scoped YAML. The server owns the draft and controls publication. CodeMirror, Inter, IBM Plex Mono, Lucide and the application bundle are served locally. The small browser application uses DOM events and isolated editor instances. No external database, CDN or telemetry service is required.

## Troubleshooting and recovery

- **Health** checks the validator, permissions, drift, backups and runtime. [Health, recovery and alerts](docs/operations.md) explains the optional endpoint probes, historical Insights and webhook settings.
- **Access Control → Simulate** explains evaluated and skipped conditions. Expand a Live Logs event to prefill a simulation or inspect the matching OIDC client. Review incomplete inputs before running the request.
- **OIDC Clients** includes diagnostics, client duplication and the Application Library. Check each integration guide before staging a template. Client activity depends on the available log window and client identifiers.
- **Overview** stores favorite client IDs in this browser per operator. The diagnostics bundle includes status and diagnostic codes, excluding YAML and raw logs.
- [Draft and backup recovery](docs/recovery.md) covers reconciliation, version comparisons, partial restore and encrypted archives. [Role configuration](DEPLOY.md#roles-and-independent-review) covers proxy identities and two-person publication.

## Operator workflow

1. Open a client, rule, setting or YAML file. Stage edits to the encrypted draft. Use the same credentials to resume it. The first matching rule wins. In **Access Control → Simulate**, save representative requests with a name and expected policy. Use sample values and omit credentials. The panel encrypts up to 32 saved requests per operator.
2. Open pending changes to compare the proposal with disk. Preflight runs saved simulations against both versions, shows changed policies first and flags unsupported cases as inconclusive. These comparisons are advisory. Review encrypted-field changes via their protected markers. Validation runs the target-version CLI against isolated copies with the configured Authelia environment. Use **Go to field** on a finding to open its form or highlight its key in YAML Studio. Stage the fix and rerun preflight. Review the exact diff after CLI normalization or structured changes.
   Use **Undo last change** in pending changes to preview and reverse one staged edit. The panel encrypts up to ten prior revisions and checks the disk and draft revisions again when you confirm. Undoing the first edit clears the draft. Redo remains available until a new edit or disk change.
3. Approve the diff and type the displayed phrase when requested. The server validates again, checks for disk drift, saves an encrypted pre-change snapshot, writes the candidate and requests one restart. If readiness goes unconfirmed, reopen the panel to see the write outcome, redacted logs and remaining cooldown. Recheck readiness to give a slow startup time to finish. **Compare & restore** opens the snapshot from immediately before the write for normal review and confirmation. While recovery is pending, the panel can retain one extra snapshot beyond the retention limit.
4. **Backups → Create snapshot** captures disk, including all managed split YAML. Verification checks the GCM tag, file set, file checksums and revision. The downloaded JSON contains masked YAML for review. Recovery uses the encrypted files in the state volume and the escrowed storage key.

Keyboard shortcuts work outside text editors and dialogs. Press Ctrl/Cmd+K to search destinations, client IDs, domains and settings. Press 1–9 for sidebar destinations, V for validation, / for log search, and Escape to close an open dialog. YAML Studio uses Ctrl/Cmd+S to stage the active file. Touch users can use the reorder handle or the adjacent move controls.

### Check the panel version

**Overview** shows the running Authelia Admin version and links to [GitHub](https://github.com/jonikulta/authelia-admin). Select **Check for updates** to compare it with stable panel tags on Docker Hub. This makes an outbound request from the panel to `hub.docker.com` only when clicked. It sends no configuration or credentials and installs nothing.

### Generate an OIDC client password

When adding or editing a confidential client, open **Generate a secret hash** and select **Generate password**. The browser generates a random 64-character password and sends it to the panel for bcrypt hashing. The editor fills in **Hashed secret** automatically.

Select **Copy password** and save the original in your password manager for the client application. **I’ve saved it** clears the password from the editor and enables staging. Closing the editor also clears it. Only the hash goes into the draft, so you cannot retrieve the password later.

## API contract

The running panel exposes the operation list, minimum roles and shared request schemas at `GET /openapi.json`. Send JSON via `POST /api/{operation}` with the exact configured Origin. The browser sends the HttpOnly SameSite cookie. After login, pass the state response’s `csrf` value as `X-CSRF-Token` on every operation except state. Data responses are JSON, errors are `{"error":"message"}`. Authentication failures return 401, origin and CSRF failures 403, rate limits 429 and rejected operations 400. Include `base` (disk revision) and `rev` (candidate revision) from state on each state-changing request. Reload state after a successful mutation. Revisions are opaque hashes over the ordered file map.

| Operation | Input | Result |
| --- | --- | --- |
| `login`, `logout` | `{password}` or empty object for logout | Session cookie created or removed. Trusted header mode and opt-in [passwordless access](DEPLOY.md#authentication-and-control-boundary) also create sessions through state. |
| `state` | `{}` | User, CSRF, masked file map, base, rev, pending/stale flags, risks, last check, filtered target status, snapshot list and newest 500 audit entries. |
| `save` | `{name,source}` | Stage one entire managed file after parsing the complete candidate. |
| `edit` | `{changes:[{path,value}]}` | A path is an array of keys and zero-based indexes. Use one of `value`, `yaml` (scoped mapping), `remove:true`, or `move:[from,to]` (sequence path). |
| `undo-preview` | Revision pair | Masked reverse diff, whether undo clears the draft and a confirmation ticket. |
| `undo` | Revision pair plus `{ticket,confirm:true}` | Restore the previous staged files or clear the first edit. |
| `recheck` | `{id}` from `state.recovery` | Check the target's readiness without restarting it. |
| `discard` | Revision pair | Remove the current user's draft. |
| `check-updates` | `{}` | Latest stable panel version and whether an update is available. |
| `hash` | `{secret}` | bcrypt digest of a random 32–72 byte client secret. Save the original in the client's secret store. |
| `simulate` | `{domain,method,subject,ip,resource,query}` | Matching zero-based index and policy, or `{inconclusive:true}`. Index −1 means the default policy applied. |
| `save-simulation`, `remove-simulation` | Revision pair plus simulation fields, `name`, `expected` and optional existing `id` to update. To remove, supply the revision pair and `id`. | Updated list of saved requests in `simulations`, also available from `state`. Updating a request replaces its ID. |
| `validate`, `review` | Revision pair and optional `restore` snapshot ID | Findings with a setting `path` where available, saved simulation comparisons, per-file masked line diffs, required phrase and an expiring ticket for eligible reviews. |
| `apply` | Revision pair plus `{confirm:true,ticket,phrase}` | Filtered post-restart status after readiness. Send an empty phrase when none was requested. |
| `backup` | Revision pair | Encrypted snapshot ID. |
| `verify`, `download` | `{id}` | Original checksums, revision and creator. Download includes a comment-free protected preview. |
| `client-icons` | `{index,rev}` | Get bounded image candidates for a configured client. Requires the current revision and a panel session. |
| `clear-logs` | `{confirm:true}` | Reset live events for all panel users. The audit entry stores the file position or Docker timestamp used on subsequent reads. |
| `logs` | `{private:true}` | Source and most recent redacted events. False enables identifier viewing and records that choice. |

## Guardrails

| Finding | Enforcement |
| --- | --- |
| Malformed mappings, aliases, duplicate keys or duplicate top-level sections | Reject staging. Use explicit YAML and assign a section to one file. |
| Unsafe or absent callback for a browser grant, duplicate client ID, unprotected confidential secret, secret on a public client, incompatible PKCE grant | Block publication. Loopback HTTP is allowed. Check custom schemes and client-specific flows in the matched Authelia version. |
| Registered client removal, secret rotation, weaker grants or PKCE, broad bypass, likely protected-host lockout, weaker cookies or storage-key change | Require a revision-specific phrase in addition to the review checkbox. All configured clients are treated as registered, including those absent from the log window. |
| Shadowed rules, suspicious sections, unavailable Redis or factor configuration | Display findings. Shadowing checks handle simple earlier domain-only rules. The CLI handles version-specific schema errors and unknown nested keys. |
| Missing or failed CLI, missing control target, stale revision, expired review or restart inside 60 seconds | Reject apply. Review tickets bind to the operator session, candidate, file set and disk hashes for five minutes. |

Set `AUTH_DOMAIN` to include the login portal in lockout checks. The browser origin supplies the panel hostname. Test access from a separate session before closing the current one. The simulator evaluates supported rule matchers locally. It cannot reproduce the live proxy’s headers, existing sessions or every version-specific matcher. The CLI validates schema and configuration. It cannot confirm that a database migration will succeed, an upstream is available or the next login will succeed.

## Security and operations

- Each authenticated administrator can change the managed configuration and read operational metadata. Treat this as equivalent to control of the identity service. Use HTTPS through a trusted ingress, minimize network peers and isolate writable mounts. See [deployment controls](DEPLOY.md).
- Keep credentials in external secret files. The panel masks recognized credential fields and PEM keys, retains encrypted draft and snapshot contents, and strips comments from downloads. Log masking is pattern-based. Arbitrary comments, unusual fields and free-form messages can carry sensitive information. Treat exports and audit hashes as administrative data. Never stage a secrets-only file as general configuration.
- Structured changes retain YAML nodes and comments where supported. The serializer may normalize indentation, quotes and whitespace. Review the proposed text. Stage raw YAML to control exact formatting. One writer, regular files up to 1 MiB each, named directory mounts and a local filesystem with durable renames are required. Independent readers can observe an intermediate state across multiple renames. The encrypted journal rolls back interrupted writes at startup.
- The append-only JSONL audit log chains each record to its predecessor and verifies the chain at startup. An administrator with write access to the state volume can truncate or rebuild that chain. Ship the file to immutable external storage for independent retention. Keep the state mount private, monitor capacity and back up the state volume and key separately.
- Statistics summarize the bounded log tail and recent audit records. Outcomes and MFA/token mentions are inferred from log messages. The time selector cannot recover older entries outside that tail. Rule and client counts reflect configured YAML, including the displayed draft. Runtime tokens, sessions, user records, factor registrations and database contents remain under Authelia's control. Snapshot restore covers managed YAML, excluding databases and external secrets.
- Use `LOG_FILE` for line-delimited logfmt, JSON or journal JSON exported by a host service into a read-only mount. Otherwise the panel uses the restricted container log route. Configure a log source containing Authelia events only. Restart readiness requires a new start timestamp and a healthy Docker health check or successful configured HTTP probe.

## Verification

Run the following from this directory. The isolated browser fixture binds loopback and cleans up its own state. The API tests use simulated validation and control services. The optional CLI fixture runs against the binary named in VALIDATOR.

```sh
npm ci
npm run build
npm test
# Include the real validator test with the matching CLI installed
VALIDATOR=/usr/local/bin/authelia npm test
npx playwright install chromium
node test/browser.mjs
# Optional cross-browser checks
npx playwright install firefox webkit
TEST_BROWSER=firefox node test/browser.mjs
TEST_BROWSER=webkit node test/browser.mjs
docker compose config --quiet
```

The browser test signs in and visits all views at desktop and phone widths, checks page and control overflow, exercises mobile navigation and dialogs across viewport changes, checks log filters and every Settings section, moves a rule, discards the staged draft, verifies a snapshot and opens a blocked restore. For staging, also check the matched validator image, directory permissions, service discovery, cookie scope, an actual login, readiness, and restore against an isolated Authelia deployment using the steps in [DEPLOY.md](DEPLOY.md).


### Real container lifecycle

After building both images locally, run `AUTHELIA_CONTROL_IMAGE=authelia-control:0.2.3 python3 test/staging.py` from this directory on a Linux test host with a local Docker Engine. This opt-in test needs Docker access and uses the bundled proxy with its socket mount. The fixture runs a separate instance using the image's bundled Authelia binary, a disabled synthetic account and unique random secrets. The test creates a private network, publishes zero ports, applies a theme edit, verifies a new start timestamp and HTTP readiness, waits out the restart cooldown and restores the previous YAML. It checks creation of both recovery snapshots. Expect about 80 seconds. The cleanup targets only the randomly named test services and network.

### Application icons

Opening OIDC Clients triggers optional server-side icon discovery for the first eligible HTTPS redirect origin per client. The panel checks the root page, same-origin icon links and conventional favicon paths. It sends no panel cookies or callback parameters. Only public IPv4 destinations on port 443 are eligible. Lookups are cached for 15 minutes. A client without a usable image shows its initials. The browser prefers icons with transparent pixels.

### Client scopes

The client form shows standard scopes, provider-defined scopes and any other values already assigned to the client. Unchanged inherited defaults stay implicit. Use YAML to define new application-specific scopes. The form checks common grant and bearer authorization conflicts. Run preflight before applying a draft.

### Reading events

**Clear logs** resets the panel's live events, exports and log-based statistics for everyone after confirmation. The action applies across filters. It leaves the original source and audit history intact. Other sessions pick up the reset on their next refresh. The panel restores its position from the audit entry on startup. A new or truncated source file is read from the beginning of its available tail.

Live Logs shows 40 records per page, newest first. Search includes the redacted metadata. Export includes all matching records in the current tail. Expand **Event details** to inspect and copy one JSON record. The viewer holds updates while reading older pages, scrolling down, selecting text or inspecting details. Close details and return to the top of the newest page to resume. Switching privacy mode clears the search and fetches a fresh tail.

For editors and administrators, **Event details** links to up to three candidate access rules in configuration order. The links use exact and wildcard domains from the current configuration or draft. A host match alone cannot identify which rule decided the original request. Use **Simulate request** to review the inputs and evaluate rule order and other conditions.

The API's `client` value comes from `oidc_client_id`, `client_id` or `clientId` when supplied. If those fields are missing, the parser also recognizes a quoted `client with id` in the message or error text. Extra fields are in `metadata`. “Not reported” means the record has no usable client identifier. Admin audit entries describe configuration actions and may have no client association. The viewer preserves the existing source limits of 3,000 lines and, for files, the last 2 MiB. Multiline strings within a record are preserved. Separate physical lines remain separate events.
