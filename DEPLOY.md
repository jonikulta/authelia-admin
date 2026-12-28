# Deploy the administration panel

Run these commands from the project root. This Compose project joins the existing external `service-network`. It expects a separately managed Authelia container and does not create, update or start that service. Test with an isolated target and a separate configuration directory first.

## Pull the public images

For a new installation, copy `.env.example` to `.env` if you want to start from the sample settings. In a new or existing `.env`, set these entries for both the panel and control services.

```dotenv
AUTHELIA_ADMIN_IMAGE=jonikulta/authelia-admin:latest
AUTHELIA_CONTROL_IMAGE=jonikulta/authelia-control:latest
PANEL_PULL_POLICY=never
```

Pull both images on the Docker daemon used by Compose. The wizard checks the local panel image. With `PANEL_PULL_POLICY=never`, Compose uses the local copies of both images. Repeat both pulls and rerun the wizard before upgrading.

```sh
docker pull jonikulta/authelia-admin:latest
docker pull jonikulta/authelia-control:latest
```

The [panel image](https://hub.docker.com/r/jonikulta/authelia-admin/tags) targets Linux on AMD64 and ARM64 and includes the Authelia 4.39.28 validator. To pin this release, replace `latest` with `0.2.0` for both images in `.env` and the pull commands. For another Authelia release, [match the target](#match-the-target) before setup.

The [control image](https://hub.docker.com/r/jonikulta/authelia-control/tags) runs the proxy on the private network. Keep the two image versions aligned. Older installations that omit `AUTHELIA_CONTROL_IMAGE` continue to run the proxy from the panel image.

## Example Compose deployment

The [example](examples/docker-compose.example.yml) pulls both `latest` images on each `up`. It connects to an existing Authelia container on a shared Docker network. Use this example as an alternative to the wizard-managed stack.

From the project root, set `TARGET` to the running container name, `CONFIG_PATH` to its absolute host configuration directory and `AUTHELIA_NETWORK` to its Docker network name. Adjust the sample values below. Run as a non-root user with Docker access and [write access to the configuration directory](#files-and-permissions).

```sh
export TARGET=authelia
export CONFIG_PATH=/srv/authelia/config
export AUTHELIA_NETWORK=service-network
export PANEL_UID=$(id -u)
export PANEL_GID=$(id -g)
export DOCKER_GID=$(stat -c %g /var/run/docker.sock)
./init.sh
docker compose -f examples/docker-compose.example.yml config --quiet
docker compose -f examples/docker-compose.example.yml run --rm --no-deps authelia-admin authelia config validate --config /config/configuration.yml
docker compose -f examples/docker-compose.example.yml up -d --wait
```

Open `http://127.0.0.1:8080` on the Docker host. Read the password from `.runtime/secrets/panel_password` on a private terminal. Verify the target under **Instance details** and [check file access after Apply](#check-file-access-after-apply) on staging. Only the control service mounts the Docker socket. It listens on the internal network at `http://authelia-control:8081`.

## Setup Wizard

On the Docker host, use Node.js 22 and a non-root account with Docker access. No npm install is needed.

```sh
./setup.js
```

The wizard also runs with `npm run setup`. For a custom socket or split configuration, set literal values for `SOCKET_PATH`, `CONFIG_FILES` and `VALUES_FILES` as needed in `.env` first. Keep credentials out of `.env`.

1. Enter the running container name. The wizard runs [Authelia build-info](https://www.authelia.com/reference/cli/authelia/authelia_build-info/) in the target and a disposable, offline container from the local panel image. A missing or mismatched release tag stops setup. Rebuild or pull the matching image, then rerun the wizard.
2. Enter the host configuration directory. The wizard checks the target's `/config` bind when present. It mounts the directory in another offline container to check read permissions on each managed file and write/search permissions on the directory as the panel user. Correct a bad path at the next prompt. Check the target load order separately.
3. Review the target, absolute path, panel identity and Docker socket group. Type `yes` to save the settings atomically with mode 0600. Press Enter to cancel. The wizard leaves other settings in place.
4. Run the printed commands to initialize credentials, validate configuration and start the panel. Then run `./setup.js --check`. This uses the running panel's control connection and readiness probe. It fails if the reported container name differs from the saved target or readiness is unconfirmed. Recheck after a slow startup without restarting. Sign in and verify **Instance details** as described in [Start and verify](#start-and-verify).

## Match the target

For manual setup, [pull the public images](#pull-the-public-images) or build a matching image as shown below. Set the target name, absolute configuration directory, image reference and socket group in `.env`. Use your actual UID and GID. Keep the environment file free of credentials. Run `./init.sh` before the first start.

Use the **container name** for `TARGET`. The control service speaks Docker Engine API 1.47. Check the installed server's API range. The build copies the validator from the official Authelia image and checks that its CLI runs under the non-root runtime user. The Dockerfile pins Authelia 4.39.28 by digest. After an Authelia upgrade, pull or build a panel image with the matching validator. [Docker API compatibility](https://docs.docker.com/reference/api/engine/) · [Authelia image layout](https://github.com/authelia/authelia/blob/v4.39.28/Dockerfile) · [Config validation](https://www.authelia.com/reference/cli/authelia/authelia_config_validate/)

```sh
docker network inspect service-network --format '{{.Name}}'
docker ps --format '{{.Names}} {{.Image}}'
docker version
export DOCKER_GID=$(stat -c %g /var/run/docker.sock)
stat -c '%u:%g %a %n' ./config ./config/configuration.yml
```

### Build for a different Authelia release

If the public image's validator differs from your target, build a local panel image using the target's digest. Replace `authelia` with the running container name.

```sh
export TARGET=authelia
target_image_id=$(docker inspect --format '{{.Image}}' "$TARGET")
export AUTHELIA_IMAGE=$(docker image inspect --format '{{index .RepoDigests 0}}' "$target_image_id")
docker build --build-arg AUTHELIA_IMAGE -t authelia-admin:0.2.0 .
```

Set `AUTHELIA_ADMIN_IMAGE=authelia-admin:0.2.0` and `PANEL_PULL_POLICY=never` in `.env` for the local build. Keep the pulled control image or build it with `docker build --target control -t authelia-control:0.2.0 .` and set `AUTHELIA_CONTROL_IMAGE=authelia-control:0.2.0`. For locally built images without repository digests, supply a matching trusted image explicitly. `SOCKET_PATH` selects another Unix socket, including a dedicated rootless daemon.

## Files and permissions

Use a non-zero `PANEL_UID` and `PANEL_GID` (defaults 1000). The identity needs read access to selected files and write and search access on their directory for atomic renames. Newly replaced files belong to this identity. Match Authelia's non-root UID or provision a shared group and group-readable modes. Check read access as the Authelia user after a staging apply. Use a directory mount on **both** containers so a rename is visible to both. Keep database files, user databases, secrets and logs outside the writable directory where possible. A compromised panel can modify files throughout that mount.

**Check the Authelia service before enabling writes.** Apply replaces each changed file with a new one owned by the panel. File-specific access control lists (ACLs) stay with the old file. If Authelia then changes ownership of `/config` to `root:root` at startup, a replacement with mode `0640` becomes unreadable to the panel. The setup wizard checks existing files, so it can pass before this happens.

Prefer running both services with the same non-root UID and GID. If the Authelia entrypoint uses `PUID` and `PGID` to set ownership, align them with `PANEL_UID` and `PANEL_GID` after checking that the identity can access Authelia’s secrets, database and logs. Changing the panel’s IDs also affects access to its existing secrets and state. [Verify permissions after a staging apply](#check-file-access-after-apply).

For an existing root-run deployment, inspect the target image’s entrypoint before overriding its command. In the Authelia 4.39.28 image tested here, `command: ["authelia"]` on the **Authelia service** skips the recursive ownership change. It also skips the switch to `PUID:PGID`, so a container starting as root stays root. Avoid this override if you rely on that switch or need to preserve custom command arguments.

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

To open the panel without signing in, set `PANEL_PASSWORDLESS=true` in the Compose project's `.env` and run `docker compose up -d authelia-admin`. This works with both the standalone and repository Compose files. **Anyone who can reach the panel gets full administrator access**, including other containers on the service network. Restrict access to trusted clients before enabling it. All visitors share the `passwordless` draft and audit identity.

Leave `TRUSTED_PROXIES` and `ADMIN_USERS` empty in this mode. The server ignores `PASSWORD_FILE`. You can remove the `panel_password` mount and secret definition to keep the generated password out of the container. Keep the storage key and control token. To restore password login, restore the password mount and default `PASSWORD_FILE`, set `PANEL_PASSWORDLESS=false` and recreate the panel.

The default listener is published on host loopback. Open `http://127.0.0.1:8080` locally or forward it over SSH. Set `ORIGIN` to the exact browser origin, including any non-default port. For a reverse proxy, use HTTPS and forward requests to `authelia-admin:8080` on `service-network`. Restrict membership of this network. Sessions are held in memory and expire after 30 minutes idle. Mutations check both origin and the session CSRF token.

For forward authentication, give the proxy a fixed address and configure e.g. `TRUSTED_PROXIES=172.22.0.9/32` and `ADMIN_USERS=alice,bob`. Strip any incoming `Remote-User` header and set it solely from the successful authentication response. The application checks the direct TCP peer. Trust only the proxy's exact IPs. To disable local login set `PASSWORD_FILE=` and remove the `panel_password` mount and secret definition. Keep independent host access for recovery if Authelia cannot start.

The panel receives a bearer token for an isolated control service, with three fixed operations on `TARGET` only. It receives filtered inspect fields, a bounded log stream and restart access. The control container has no published port and joins only the private network. Keep the token secret. A compromised panel can invoke those operations directly, bypassing UI safeguards.

**Docker socket access can confer host root privileges.** A read-only bind still permits mutating API calls. Only the dedicated proxy has socket access. Restrict its daemon with a Docker authorization plugin or a separate rootless engine where possible. To use an independently managed proxy, remove the bundled service and dependency, point `CONTROL_URL` at its compatible authenticated endpoint, and restrict network access to the panel. For a socket-free fallback, also clear `CONTROL_URL`. Validation, drafts and backups remain available, and apply/restart fail closed. Keep raw sockets out of the web container. [Docker daemon security](https://docs.docker.com/engine/security/)

## Start and verify

```sh
docker compose config --quiet
docker compose run --rm --no-deps authelia-admin authelia config validate --config /config/configuration.yml
docker compose up -d --wait
docker compose ps
# Display the password only on your own secure terminal.
cat .runtime/secrets/panel_password
```

For split files, append one `--config` argument per additional file in load order. Run a single panel replica. The writer serializes operations in process. Per-file renames and an encrypted recovery journal protect interrupted writes. Concurrent external writes and live reload during a multi-file change can expose mixed generations. Coordinate changes with other operators and disable independent watchers.

1. Verify unauthenticated API access fails, session login works and the target name, status and log source match expectations.
2. On staging, create a snapshot, verify its hash and inspect the masked download. Save a draft and confirm disk hashes stay unchanged. Check invalid YAML, an insecure callback and a changed disk revision block the appropriate operations.
3. Review the diff, confirm any typed challenge, then apply on staging. Confirm readiness, the timestamp change and the audit result. [Check file access](#check-file-access-after-apply) and reload the console. Without Redis, users can lose sessions. Allow the one-minute cooldown before reviewing and restoring the snapshot.
4. If readiness fails, inspect the target logs before retrying. An applied configuration can already be on disk. Use a verified snapshot for rollback and keep a host-side recovery copy available. Monitor state disk usage and export the audit chain to independent storage for tamper evidence beyond this host.

## Check file access after Apply

Run this from the panel Compose project before and after applying a small change on staging. Wait for Authelia to restart before the second check. For the example deployment, add `-f examples/docker-compose.example.yml` after `docker compose`.

```sh
docker compose exec -T authelia-admin sh -ec '
  id
  cd /config
  ls -ldn .
  test -w . && test -x . || { echo "Cannot replace files in /config"; exit 1; }
  IFS=,
  set -f
  for file in $CONFIG_FILES $VALUES_FILES; do
    ls -ln "$file"
    test -r "$file" || { echo "Cannot read $file"; exit 1; }
  done
'
```

### Console unavailable after a restart

If you see **“Operation failed. Check file access and input types.”** or **“The panel cannot read configuration.yml”**, run the check above. It shows numeric owners and permissions without printing file contents.

1. If a file is missing, verify the directory bind and the filenames in `CONFIG_FILES` and `VALUES_FILES`. If ownership changed, correct the [Authelia startup settings](#files-and-permissions) first. Recreate the Authelia service if you changed its Compose settings.
2. Restore access to the affected file on the host. For example, on a Linux host with POSIX ACLs and a panel running as host UID 1000, `sudo setfacl -m u:1000:r /srv/authelia/config/configuration.yml` restores read access. Substitute your host UID and path. This repairs the current file only. Avoid granting everyone read access or changing ownership of the entire configuration directory.
3. Repeat the check, click **Retry** and verify the applied change before submitting it again. The change may already be live. Confirm that the next staging apply and restart preserve access.


## Roles and independent review

With forward authentication, list each proxy identity in exactly one comma-separated variable. The panel checks the trusted TCP peer and the authenticated `Remote-User` header on every proxy request. Remove incoming identity headers at the proxy before setting them from the authentication result.

| Variable | Permissions |
| --- | --- |
| `VIEWER_USERS` | Dashboard counts, private log tail, log statistics and simulations against disk |
| `EDITOR_USERS` | Viewer features plus masked configuration, personal drafts, preflight, client diagnostics and Health |
| `ADMIN_USERS` | All features including audit, Insights, log identifiers, backup operations, restore and restart |

Local password sessions and passwordless access retain administrator privileges. Disable both to enforce proxy-only roles. Keep at least one proxy administrator and an independent path to the host. A proxy identity named `admin` conflicts with the local password identity when local login is enabled.

Set `REQUIRE_APPROVAL=true` with at least two distinct proxy administrators, `PASSWORD_FILE=` and `PANEL_PASSWORDLESS=false` for independent publication. After review, the first administrator submits the revision. Another administrator refreshes the panel, selects **Review submission**, checks the diff and confirms apply. This also covers restarts without edits and snapshot restores. The panel verifies the source draft, disk and reviewed candidate before applying. Changing the submitted draft invalidates the request. An approver's own draft stays separate and may need reconciliation. Change notes enter the audit log, so keep secrets out of them.

See [backup recovery](docs/recovery.md) for scheduled snapshots and [operational checks](docs/operations.md) for optional reporting and alerts. Configure extra mounts for external archives and webhook secrets before setting their paths.
