# Deploy the administration panel

Run these commands from `admin/`. This Compose project joins the existing external `service-network`. It expects a separately managed Authelia container and does not create, update or start that service. Test with an isolated target and a separate configuration directory first.

Copy `.env.example` to `.env` and set the target name, absolute configuration directory, image reference and socket group. Use your actual UID and GID. Keep the environment file free of credentials. Run `./init.sh` before the first start. If you already built the matching image or pulled it by digest, skip the local build command.

## Match the target

Use the **container name** for `TARGET`. The control service speaks Docker Engine API 1.47. Check the installed server's API range. The build copies the validator from the official Authelia image and checks that its CLI runs under the non-root runtime user. The Dockerfile pins Authelia 4.39.28 by digest. Set `AUTHELIA_IMAGE` to the deployed instance's immutable image reference when it differs. Rebuild whenever the target is upgraded. [Docker API compatibility](https://docs.docker.com/reference/api/engine/) · [Authelia image layout](https://github.com/authelia/authelia/blob/v4.39.28/Dockerfile) · [Config validation](https://www.authelia.com/reference/cli/authelia/authelia_config_validate/)

```sh
docker network inspect service-network --format '{{.Name}}'
docker ps --format '{{.Names}} {{.Image}}'
docker version
export TARGET=authelia
target_image_id=$(docker inspect --format '{{.Image}}' "$TARGET")
export AUTHELIA_IMAGE=$(docker image inspect --format '{{index .RepoDigests 0}}' "$target_image_id")
export DOCKER_GID=$(stat -c %g /var/run/docker.sock)
stat -c '%u:%g %a %n' ./config ./config/configuration.yml
```

Save these non-secret settings in `.env` for repeatable builds. For locally built images without repository digests, supply a matching trusted image explicitly. `SOCKET_PATH` selects another Unix socket, including a dedicated rootless daemon.

## Files and permissions

Use a non-zero `PANEL_UID` and `PANEL_GID` (defaults 1000). The identity needs read access to selected files and write and search access on their directory for atomic renames. Newly replaced files belong to this identity. Match Authelia's non-root UID or provision a shared group and group-readable modes. Check read access as the Authelia user after a staging apply. Use a directory mount on **both** containers so a rename is visible to both. Keep database files, user databases, secrets and logs outside the writable directory where possible. A compromised panel can modify files throughout that mount.

Run the idempotent initializer as the host user whose numeric UID will run the panel. It generates an independent password, storage key and control token with owner-only permissions. Existing secrets are reused. Keep the password in an administrative password manager and escrow the storage key separately from encrypted backups. Replacing it strands previous snapshots, drafts and recovery journals. [Compose secrets](https://docs.docker.com/compose/how-tos/use-secrets/)

```sh
export PANEL_UID=$(id -u)
export PANEL_GID=$(id -g)
./init.sh
```

| Variable | Purpose |
| --- | --- |
| `CONFIG_PATH` | Read/write bind, default `./config`. |
| `CONFIG_FILES` | Ordered comma-separated YAML basenames, default `configuration.yml`. Match target load order. Each top-level section must have one owner. |
| `STATE_PATH`, `KEEP` | Private persistent directory (default `./.runtime/state`), newest 30 snapshots retained by default. Back up this directory off-host. |
| `PANEL_SECRETS` | Defaults to `./.runtime/secrets`. Override both state and secret paths when moving storage. |
| `AUTH_DOMAIN`, `ISSUER` | Authelia hostname for lockout warnings, public issuer URL for endpoint previews. |
| `READINESS_URL` | Optional trusted, target-specific HTTP health URL reachable from the panel. Otherwise Docker health must become healthy after the start timestamp changes. |
| `LOG_FILE` | Empty uses the Docker logs API. Set `/config/authelia.log` if Authelia writes that file. Check read permission after rotation. |

Mirror the target's secret sources for validation. For example, an LDAP deployment can add a Compose secret named `ldap`, append it to the web service secrets, and set `AUTHELIA_AUTHENTICATION_BACKEND_LDAP_PASSWORD_FILE=/run/secrets/ldap`. Supply the same Authelia environment and certificate paths as the target, with absolute paths for referenced files. Candidate validation uses a private temporary directory. Test remote connections after validation. [Authelia secret sources](https://www.authelia.com/configuration/methods/secrets/)

Use plain split configuration documents. The validator passes each configuration document as `--config`. On releases whose CLI exposes `--config.filters.values`, set `VALUES_FILES=values.yml,regional.yml` to manage additional plain YAML mapping files in YAML Studio. The pinned 4.39.28 image lacks this flag, so keep this option empty on that version. It fails validation if configured with an incompatible CLI. The validator passes them in order using `--config.filters.values`. They share the snapshot, retention and rollback lifecycle. Values files may contain arbitrary field names. Keep secret material external and mount secret files separately. The panel omits values contents from downloads. Template directives, includes and dynamically computed sections require a separately controlled rendering pipeline. Only use this setup when the target consumes the same plain YAML and CLI inputs. Include external secret files, user databases and runtime databases in your separate recovery plan.

For journald, forward only the Authelia unit to a rotated, access-controlled file on the host. For example, a supervised `journalctl -u authelia.service -f -o cat` can feed a writer that handles rotation. Bind its directory read-only to `/logs` on the panel and set `LOG_FILE=/logs/authelia.log`. The viewer reads a bounded tail. Treat exported logs as sensitive because application messages can contain arbitrary identifiers.

## Authentication and control boundary

To open the panel without signing in, set `PANEL_PASSWORDLESS=true` in the Compose project's `.env` and run `docker compose up -d authelia-admin` with the rebuilt image. This works with both the standalone and repository Compose files. **Anyone who can reach the panel gets full administrator access**, including other containers on the service network. Restrict access to trusted clients before enabling it. All visitors share the `passwordless` draft and audit identity.

Leave `TRUSTED_PROXIES` and `ADMIN_USERS` empty in this mode. The server ignores `PASSWORD_FILE`. You can remove the `panel_password` mount and secret definition to keep the generated password out of the container. Keep the storage key and control token. To restore password login, restore the password mount and default `PASSWORD_FILE`, set `PANEL_PASSWORDLESS=false` and recreate the panel.

The default listener is published on host loopback. Open `http://127.0.0.1:8080` locally or forward it over SSH. Set `ORIGIN` to the exact browser origin, including any non-default port. For a reverse proxy, use HTTPS and forward requests to `authelia-admin:8080` on `service-network`. Restrict membership of this network. Sessions are held in memory and expire after 30 minutes idle. Mutations check both origin and the session CSRF token.

For forward authentication, give the proxy a fixed address and configure e.g. `TRUSTED_PROXIES=172.22.0.9/32` and `ADMIN_USERS=alice,bob`. Strip any incoming `Remote-User` header and set it solely from the successful authentication response. The application checks the direct TCP peer. Trust only the proxy's exact IPs. To disable local login set `PASSWORD_FILE=` and remove the `panel_password` mount and secret definition. Keep independent host access for recovery if Authelia cannot start.

The panel receives a bearer token for an isolated control service, with three fixed operations on `TARGET` only. It receives filtered inspect fields, a bounded log stream and restart access. The control container has no published port and joins only the private network. Keep the token secret. A compromised panel can invoke those operations directly, bypassing UI safeguards.

**Docker socket access can confer host root privileges.** A read-only bind still permits mutating API calls. Only the dedicated proxy has socket access. Restrict its daemon with a Docker authorization plugin or a separate rootless engine where possible. To use an independently managed proxy, remove the bundled service and dependency, point `CONTROL_URL` at its compatible authenticated endpoint, and restrict network access to the panel. For a socket-free fallback, also clear `CONTROL_URL`. Validation, drafts and backups remain available, and apply/restart fail closed. Keep raw sockets out of the web container. [Docker daemon security](https://docs.docker.com/engine/security/)

## Start and verify

```sh
docker compose config --quiet
docker build --build-arg AUTHELIA_IMAGE -t authelia-admin:0.1.0 .
docker compose run --rm --no-deps authelia-admin authelia config validate --config /config/configuration.yml
docker compose up -d --wait
docker compose ps
# Display the password only on your own secure terminal.
cat .runtime/secrets/panel_password
```

For split files, append one `--config` argument per additional file in load order. Run a single panel replica. The writer serializes operations in process. Per-file renames and an encrypted recovery journal protect interrupted writes. Concurrent external writes and live reload during a multi-file change can expose mixed generations. Coordinate changes with other operators and disable independent watchers.

1. Verify unauthenticated API access fails, session login works and the target name, status and log source match expectations.
2. On staging, create a snapshot, verify its hash and inspect the masked download. Save a draft and confirm disk hashes stay unchanged. Check invalid YAML, an insecure callback and a changed disk revision block the appropriate operations.
3. Review the diff, confirm any typed challenge, then apply on staging. Confirm readiness, the timestamp change and the audit result. Without Redis, users can lose sessions. Allow the one-minute cooldown before reviewing and restoring the snapshot.
4. If readiness fails, inspect the target logs before retrying. An applied configuration can already be on disk. Use a verified snapshot for rollback and keep a host-side recovery copy available. Monitor state disk usage and export the audit chain to independent storage for tamper evidence beyond this host.
