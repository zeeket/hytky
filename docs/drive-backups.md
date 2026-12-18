# Hytky PostgreSQL recovery with Google Drive

Starting at 02:00 UTC the host creates one custom-format PostgreSQL dump per
day. A persistent 15-minute timer catches missed runs. Each run retries pending
uploads before starting a new dump. As the dump grows, the host checks that
there is still room above the disk threshold to encrypt the largest queued
or incoming archive a second time. The first
verified daily archive of each UTC month also serves as its monthly copy.
Keep the latest 30 daily recovery points and the first available recovery
point in each of the latest 12 distinct months. Monthly files can overlap the
daily set.

A successful daily schedule can lose up to a day of writes. Outages can
extend that window. This covers the application database only. Preserve
infrastructure configuration, database roles, other files and secrets
separately. There is no continuous WAL archive or synchronous replica.

## Prepare recovery keys on a trusted Mac

Install age 1.4 or newer and the GitHub CLI. Use a strong independent
passphrase. Keep the identity outside all synced folders. Run once in a
terminal. The directory creation deliberately fails if the directory exists.

```bash
brew install age gh
(
  set -euo pipefail
  umask 077
  mkdir -p "$HOME/.config"
  mkdir -m 700 "$HOME/.config/hytky-backup"
  cd "$HOME/.config/hytky-backup"
  age-keygen | age -p -o identity.age
  age -d identity.age | age-keygen -y > recipient.txt
  printf 'recovery test' | age -R recipient.txt | age -d -i identity.age | grep -Fx 'recovery test'
  shasum -a 256 recipient.txt
)
```

Record the fingerprint independently and verify two offline copies of
`identity.age` in separate locations. Store the passphrase separately and
provide a documented recovery process for an authorized second custodian.
Losing the identity or passphrase makes the archives inaccessible. Only the
public recipient goes to GitHub. Restrict changes to Production secrets,
release tags, workflows and environment approvals.

## Prepare Workspace and GitHub

1. Sign in with the Workspace account at [Google Drive](https://drive.google.com/).
   Choose **Shared drives → New** and create an empty drive named **Hytky Backups**.
   Keep the recovery account as Manager. Open the drive at its root and copy
   the ID after `/folders/` in the address bar, excluding any query string.
   This is `BACKUP_DRIVE_ID`. A subfolder ID will fail the inventory check.
2. In [Google Cloud](https://console.cloud.google.com/projectcreate), create a
   dedicated project under the Workspace organization. Select it and enable the
   [Google Drive API](https://console.cloud.google.com/apis/library/drive.googleapis.com).
3. In [Google Auth Platform](https://console.cloud.google.com/auth/overview)
   set up an **Internal** app named **Hytky Backups**. Add only
   `https://www.googleapis.com/auth/drive.file` under **Data Access**. In
   **Clients**, create a **Desktop app** and download its JSON to
   `~/.config/hytky-backup/oauth-client.json`. Set permissions to `600`.
   Use a dedicated client separate from Calendar.
4. Sign in to the GitHub CLI with access to the Production environment.
   From the repository root, run `npm ci --prefix gcalservice` if needed,
   then `node gcalservice/setup-backup-oauth.mjs`. Authorize a Workspace
   user with Contributor or higher access to the Shared Drive. The helper
   checks the granted scope and sends the client ID, client secret and
   refresh token directly to `BACKUP_DRIVE_CREDENTIALS` in GitHub Production.
   Keep the client file outside the repository and synced folders.
5. Verify the production SSH host key fingerprint through a trusted host
   console. Use the SHA256 fingerprint of the host key negotiated by the release
   SSH action. Enter it and the other secrets through the prompts below.

```bash
(
  set -euo pipefail
  production_secret() {
    gh secret set "$1" --repo zeeket/hytky --env Production
  }
  production_secret BACKUP_AGE_RECIPIENT < "$HOME/.config/hytky-backup/recipient.txt"
  production_secret BACKUP_DRIVE_ID
  production_secret BACKUP_SSH_FINGERPRINT
)
```

Use the existing Production Telegram recipient. When ready, enable installation
on the next normal versioned release.

```bash
gh variable set BACKUP_ENABLED --body true --repo zeeket/hytky --env Production
```

The x86-64 Linux installer validates the pinned age download and stores
credentials, queue, local Ed25519 signing key and receipts under
`~dettmann/.config/hytky-backup-service` outside the checkout. The worker
runs from the release digest. Compare the logged recipient fingerprint with
your offline record. Removing the variable does not uninstall a running timer.
For emergency shutdown use `sudo systemctl disable --now hytky-backup.timer`,
stop the active service and revoke Drive access if necessary. Preserve queued
archives and investigate the cause before reactivation.

## Verify and maintain

```bash
make backup-drive
make backup-status
make backup-list
make backup-retention
```

The manual command creates or retries today's backup. A verified day is
idempotent. Inspect the Drive file ID and SHA-256 against the local receipt.
The timer retries failed attempts and alerts via the existing Telegram bot.
A failed manual run returns an error. Check `journalctl -u hytky-backup.service`,
disk space, Workspace quota and Workspace user access on failure. If the
host or timer stops running, it cannot send an alert.

A receipt is one line containing the archive filename, Drive file ID and
SHA-256 checksum. The service uses it to skip completed days and check
retention. On first installation it rebuilds receipts from Drive, trusting
the inventory visible at that time. Changes or deletions before that point
cannot be detected from those receipts. No operator copy is required.

The retention report checks remote inventory against receipts. Missing retained
copies, unexpected archives and checksum differences stop the report.
Only a separate Drive manager should move files marked `review` to trash,
after a successful restore drill. The production worker has no
deletion operation. There is no automatic deletion. Shared Drive contributors
can edit files, so retain an independently protected copy for resilience against
credential compromise.

## Restore drill

Download the selected binary from the Shared Drive using an authorized recovery
account. Compare its SHA-256 with the Drive listing or an independent receipt if available. Use Docker
on a trusted machine with enough memory for the restored database. The prompt
for the same identity passphrase appears twice.

```bash
shasum -a 256 backups/hytky-2026-12-17.dump.age
make backup-restore-local FILE=backups/hytky-2026-12-17.dump.age
```

The tool decrypts the outer envelope to an encrypted temporary file and
streams the inner decryption into a fresh PostgreSQL 19 container with no
network, host ports or persistent database volume. Follow the printed commands
to inspect migration history, representative data and constraints, then stop
the disposable container. Record the archive ID, result and recovery time.
Repeat quarterly and after credential or format changes. Never use the legacy
`make restore` for these archives. Follow the [server replacement checklist](disaster-recovery.md) for
operator copies, SSH verification, a write freeze and production cutover.

For key rotation, first drain the queue, perform a recovery drill, and preserve
the old identity until all associated backups expire. Stop the timer and service.
Generate a new identity in a new directory, verify its fingerprint, update the
Production recipient and explicitly update only the `recipient` field of the
private host config under the operator account to match. The installer refuses
unexpected recipient or destination changes. Release, verify a new day's
backup and restore it using the new identity. If the refresh token expires or is revoked, run the OAuth helper again
with the same client and Workspace account, then deploy a new release to
update the host credentials. Verify the backup inventory after deployment.

## Security boundary and tests

The production producer streams `pg_dump -Fc` to age. It checks both exits
and the envelope before publishing signed ciphertext. The isolated worker
checks the Ed25519 signature, format, length and hashes, then encrypts the
validated bytes again using the TypeScript age implementation and the same
public recipient. Only this second envelope goes to the upload routine. The
worker rechecks each outgoing chunk and verifies Drive's final metadata and
checksum. Budget temporary disk for both envelopes plus any pending days.

A format check cannot prove the contents are encrypted. The independent
second pass protects the upload even if plaintext passes earlier checks.
A compromised host administrator or modified trusted worker could bypass
these controls. Drive itself accepts arbitrary bytes. Never put legacy SQL
files, pre-migration dumps or recovery keys in the Shared Drive.

Run `npm ci --prefix gcalservice` and `make test-backup` with Node LTS,
Python 3.11+, OpenSSL 3, age 1.4 and Docker. The test transport stays local
and exercises a disposable PostgreSQL round trip. Live Workspace access
and Telegram alerts require separate verification during activation.
