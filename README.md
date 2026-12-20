# HYTKY

[![Prettier](https://github.com/zeeket/hytky/actions/workflows/prettier-check.yml/badge.svg)](https://github.com/zeeket/hytky/actions/workflows/prettier-check.yml)
[![ESLint](https://github.com/zeeket/hytky/actions/workflows/next-lint-check.yml/badge.svg)](https://github.com/zeeket/hytky/actions/workflows/next-lint-check.yml)

[![Playwright Tests](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/zeeket/hytky/main/.github/badges/tests-playwright.json)](https://github.com/zeeket/hytky/actions/workflows/tests.yml)
[![Jest Tests](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/zeeket/hytky/main/.github/badges/tests-jest.json)](https://github.com/zeeket/hytky/actions/workflows/tests.yml)

[![Combined Test Coverage](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/zeeket/hytky/main/.github/badges/coverage-combined.json)](.github/badges/coverage-combined.json)
[![Jest Test Coverage](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/zeeket/hytky/main/.github/badges/coverage-jest.json)](.github/badges/coverage-jest.json)
[![Playwright Test Coverage](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/zeeket/hytky/main/.github/badges/coverage-playwright.json)](.github/badges/coverage-playwright.json)

> Site and forum for a student organization centered around electronic music culture.

This is a [T3 Stack](https://create.t3.gg/) project bootstrapped with `create-t3-app`.
The forum login is designed to be exclusive to members of certain Telegram groups. A Telegram user's membership status in the groups is checked with [HYTKYbot](https://github.com/zeeket/HYTKYbot).

## Contributing

Run `make fix` for automatic fixes, `make check` for static checks and `make test` for unit and browser tests.
See [CONTRIBUTING.md](CONTRIBUTING.md) for setup, coding conventions and exceptions.

## Running

### Requirements

- Docker Compose
- Make

### Recommended

- Node.js
- pnpm

### Instructions

1. `git clone <this repo>`
2. `cd hytky`
3. Duplicate the sample environment variable files and populate them with your secrets:
   ```
   cp .env.example .env
   cp .hytkybot.env.example .hytkybot.env
   cp .gcalservice.env.example .gcalservice.env
   ```
4. Generate an `INTERNAL_API_SECRET` for service-to-service authentication:
   ```bash
   make generate-internal-api-secret
   ```
   Add this value to both `.env` (as `INTERNAL_API_SECRET`) and `.gcalservice.env` (if using the calendar service).
5. **All set!** :rocket: Use `make dev` for hot reloading **or** `make prod` for a production-like environment. :tada:
   - Production environments should be seeded manually with `make seed`

### Local PostgreSQL 19

`make dev` and `make prod` use separate named volumes for PostgreSQL 19.
Both start with an empty database on first use. Before recreating an older
local container, export any data you want to keep with `pg_dump` and verify
the dump. Restore it into a fresh PostgreSQL 19 database before running
migrations or seeding. The Makefile backup and restore targets operate on
the live server.

Both registry configurations mount `docker/hytky-postgres-data`. PostgreSQL
19 uses `19/docker` under that directory. An existing `18/docker` cluster
requires a separate migration before deployment. Keep it intact for rollback.
After writes resume on 19, switching back to 18 would lose newer changes.

### Local HTTPS

Logging in locally requires HTTPS on a real domain: Telegram's OIDC provider
only redirects to URIs registered in @BotFather (Bot Settings > Web Login) and
rejects `localhost` and bare IP addresses. `local.hytky.org` is an A record
pointing at `127.0.0.1` (managed in `infrastructure/main.tf`), so it resolves
to your own machine while still being a registrable public domain.

`next dev` terminates TLS itself when certificates are present, so no reverse
proxy is needed. One-time setup, run on the host:

1. Install [mkcert](https://github.com/FiloSottile/mkcert) and its CA:
   ```bash
   mkcert -install
   ```
2. Issue the certificate. `dev` and `localhost` are included so the other
   compose services can reach the app over HTTPS too:
   ```bash
   mkcert -cert-file certs/local.hytky.org.pem \
          -key-file certs/local.hytky.org-key.pem \
          local.hytky.org dev localhost 127.0.0.1
   cp "$(mkcert -CAROOT)/rootCA.pem" certs/rootCA.pem
   ```
3. Set `NEXTAUTH_URL=https://local.hytky.org` in `.env`, and
   `MAIN_APP_URL=https://dev:443` in `.gcalservice.env`.
4. Register both URLs in @BotFather under Bot Settings > Web Login:
   `https://local.hytky.org` and
   `https://local.hytky.org/api/auth/callback/telegram`.

`make dev` then serves <https://local.hytky.org>. Removing the `certs/*.pem`
files reverts to plain HTTP on port 80.

> [!NOTE]
> The certificate must come from a CA your browser trusts. Production sends
> `Strict-Transport-Security` with `includeSubDomains`, so once a browser has
> visited `hytky.org` it enforces HTTPS on `local.hytky.org` as well and offers
> no way to click through a self-signed certificate warning.

### Making changes to the database

In a development environment, use the `make migrate` command to generate and apply migrations.
Commit the following to source control:

- The entire migration history folder
- The `schema.prisma` file

### Testing Calendar Sync

**Automatic syncs happen:**

- On gcalservice startup (after verifying main app is healthy)
- Every 15 minutes (configurable via `SYNC_INTERVAL_MINUTES` in `.gcalservice.env`)

**To manually trigger a calendar sync:**

1. **Using Make (recommended):**

   ```bash
   make sync-calendar
   ```

2. **Using curl directly (if port 3002 is exposed):**

   ```bash
   curl -X POST http://localhost:3002/sync
   ```

3. **From within Docker network:**

   ```bash
   docker compose -f docker/docker-compose.dev.yml exec gcalservice curl -X POST http://localhost:3002/sync
   ```

4. **Check health status:**
   ```bash
   curl http://localhost:3002/health
   ```

The sync will:

- Fetch events from Google Calendar
- Send them to the main app via the authenticated API
- Update the sync state in the database

#### Debugging Calendar Sync Issues

The calendar sync system includes comprehensive debug logging. If syncs are failing:

1. **View gcalservice logs in real-time:**

   ```bash
   docker compose -f docker/docker-compose.dev.yml logs -f gcalservice
   ```

2. **Look for these log prefixes:**
   - `[STARTUP]` - Service startup and health checks
   - `[CRON]` - Scheduled sync triggers (every 15 minutes)
   - `[SYNC]` - Sync process steps and errors
   - `[GOOGLE]` - Google Calendar API interactions
   - `[API]` - Manual sync triggers

3. **Common issues and solutions:**
   - **Main app not ready**: Look for `[STARTUP] Main app is healthy!` in logs
     - If missing, the main app may not be responding
     - Check main app logs: `docker compose -f docker/docker-compose.dev.yml logs -f dev`
   - **Authentication failures**: Look for `UNAUTHORIZED` errors
     - Verify `INTERNAL_API_SECRET` matches in both `.env` and `.gcalservice.env`
   - **Google API errors**: Check `[GOOGLE]` logs for error codes
     - 410 error: Sync token expired (automatically handled with full sync)
     - 401/403 error: Check Google OAuth credentials in `.gcalservice.env`
   - **Network issues**: Verify `MAIN_APP_URL=http://dev:80` in `.gcalservice.env`

4. **Verify sync is running:**
   - Check for `[CRON] Scheduled sync triggered` messages every 15 minutes
   - If missing, the cron job may not be starting
   - Look for `[CRON] Periodic sync scheduled successfully` at startup

## Deployment

The username of the Telegram bot that is used for the Telegram login button on the login page is stored as a variable on this GitHub repo. This is because we want to serve the login page with SSG from the container.
To change the value to point to your own [HYTKYbot](https://github.com/zeeket/HYTKYbot):

1. Fork this repo.
2. Add the NEXT_PUBLIC_TG_BOT_NAME variable containing your bot's username to your forked repository.
3. Edit [docker/docker-compose.prod.from-registry.yml](docker/docker-compose.prod.from-registry.yml) to point to your GHCR.

You should then be able to fetch the latest working image from your GHCR and simulate a deployment locally with `make regprod`

### Provisioning and releases

OpenTofu provisions the DigitalOcean host using the configuration in
[`infrastructure/`](infrastructure/). For a missing production server, follow the
[disaster recovery checklist](docs/disaster-recovery.md). Fresh TLS hosts
start only PostgreSQL until an operator verifies SSH, restores the database
and approves a release commit. The release workflow reapplies host settings on existing
servers. Push a tag such as `v1.0.0` on a commit from `main` to trigger
[the production release workflow](.github/workflows/create-publish-docker-image.yml).

### Encrypted Google Drive backups

See the [daily and monthly backup runbook](docs/drive-backups.md) for key
generation, opt-in deployment, retention, alerts and a local recovery drill.
Use `make test-backup` to test the pipeline without Workspace credentials.

### Production release checks

A release publishes the app and migration runner in the same GHCR repository
under `vX.Y.Z` and `dbsync-vX.Y.Z`. Registry deployments require both images.
The workflow verifies their digests and Git revisions and expects an existing,
healthy PostgreSQL instance matching the configured image. Handle database
image changes separately. Never build the migration runner on the live host.

After health checks pass, the host keeps the deployed app and dbsync images
and the highest other version with both tags available for rollback. If the
requested history is unavailable, cleanup skips versioned tags.

For a one-release exception, add the exact tag to `EXCEPTIONS` in
[`ops/cleanup_images.py`](ops/cleanup_images.py). Counts include the deployed
images. For `v0.7.14`, `Retention(dbsync=1)` keeps two app images and only
the new slim migration runner. Pull the matching older dbsync tag from GHCR
if needed for rollback. Other releases default to two complete pairs.

The deployment compares applied migration checksums with the tagged checkout.
Pending migrations require a readable custom-format archive in
`~/hytky-backups/` on the server. Keep these local archives separate from the encrypted
Drive pipeline. Never copy a raw dump to Drive. Keep migrations compatible with the running app.
If a migration fails, inspect the database before retrying. Reverting an app
image does not revert database changes.

OpenTofu cloud-init and releases both run `ops/configure-host` to provision
2 GiB of persistent swap, journal limits, and the monitoring timer.
Cloud-init writes the Production secret `TELEGRAM_ALERT_CHAT_ID` to
`/etc/default/hytky-disk-monitor` (root-only, mode `0600`) on first boot.
Each release refreshes the recipient on existing hosts.
Releases require
160 MiB available RAM and 512 MiB free swap. The five-minute disk monitor
also alerts on low available memory, swap pressure, and new kernel OOM kills.
