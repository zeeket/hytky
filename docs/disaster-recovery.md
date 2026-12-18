# Production recovery checklist

**Both destroy options delete the production database and TLS volume.**
Use an isolated environment for practice. For an approved teardown on main,
choose the scope in `destroy-infra` and type its matching confirmation.

| Scope                            | Confirmation                 | Effect                                                                                                                                                 |
| -------------------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Web server only (keep email DNS) | `DESTROY WEB SERVER`         | Removes the droplet, firewall and apex and www A records. Keeps the DNS zone, MX, SPF, DKIM, DMARC, Google verification and local development records. |
| EVERYTHING!                      | `DESTROY PRODUCTION AND DNS` | Destroys all managed infrastructure including the zone and any unmanaged records within it. Mail and other services can break.                         |

Assign a recovery lead and a second operator with independent access.
Record UTC start, last verified data timestamp, affected services, acceptable
write loss, downtime budget and the decision to reopen. Keep evidence in a
restricted incident record. Never paste secrets into tickets or workflow inputs.

## Practice and prepare

- Weekly and before infrastructure changes, check `make backup-status`,
  `make backup-list` and `make backup-retention`. Expect an active timer,
  empty queue and matching Drive IDs and SHA-256 receipts. Investigate a
  missing day by 04:00 UTC. A dead host cannot alert. Assign an external
  check or an operator to check Drive daily. One daily dump can lose a day
  of writes, more if uploads fail.
- On the recovery machine install age, Node LTS and the dependencies with
  `npm ci --prefix gcalservice`. Keep the original Desktop OAuth client
  at `~/.config/hytky-backup/oauth-client.json`, the Shared Drive root ID
  on one line in `~/.config/hytky-backup/drive-id` and the offline identity
  available as described in [key custody](drive-backups.md). Use encrypted,
  unsynced temporary storage. No files from the old host are required.
- Quarterly and after key or format changes, download a real encrypted
  archive from the Shared Drive using the recovery account. Match its ID
  and `shasum -a 256 "$archive"` to the Drive listing or an independent receipt if available. Run
  `make backup-restore-local FILE="$archive"`. Check migration history,
  row counts and a known recent event, record elapsed time and stop the
  disposable container. Set the file variables below to the selected paths.
- For a full rehearsal use separate state, project, domain, credentials,
  Drive and synthetic data. Isolate outbound integrations and use staging
  certificates. The checked-in workflows target production and would need
  separate rehearsal configuration. Practice losing only that test droplet.
  Measure time to HTTPS and to a verified new backup.

## Before planned loss

1. Freeze merges, releases and automatic deploys. Confirm access to the
   DigitalOcean console, registrar, Terraform Cloud workspace, GHCR,
   GitHub Production settings, operator SSH key and offline recovery keys.
   Export all DNS records including unmanaged ones, preserve state securely,
   record deployed versions and check roles, grants, files and secrets
   outside the database. Verify `BACKUP_ENABLED=true`. Keep the old host
   available for rollback whenever possible.
2. During the agreed outage, on the verified old host as dettmann, stop
   writers and check for other write clients. Keep PostgreSQL running.

   ```bash
   cd /opt/webapp/docker
   docker compose --env-file ../.env -f docker-compose.prod.tls-registry.yml stop nginx gcalservice hytkybot hytky
   ```

3. On the operator machine with strict SSH trust already configured, run

   ```bash
   make backup
   make backup-drive
   make backup-status
   make backup-list
   make backup-retention
   ```

   **A verified UTC day is reused.** The Drive file may predate the freeze.
   The new `.sql.gz` is the final snapshot. It is plaintext under gzip.
   Use encrypted, unsynced storage and never upload it to Drive. Record its
   checksum, test `gzip -t "$sql"` and restore into a fresh isolated
   PostgreSQL 19 database using the SQL procedure below. Preserve an
   independently protected copy. Verify the Drive restore too.
   Stop the old backup timer after draining uploads, wait for the service
   to finish and check that no uploads are pending.

4. Abort on any discrepancy. If abandoning the exercise, restart the old
   containers with Compose `start`, restart the timer and verify health.
   For a planned replacement, select **Web server only (keep email DNS)**.
   The prompt cannot verify backups. Never use destruction to fix a failed apply.

## Missing host or completed destruction

For unexpected loss, fence any surviving writer first. Skip unavailable
old-host steps. Choose the newest trusted, successfully rehearsed snapshot,
document the loss window and get acceptance. If compromise is suspected,
rotate affected credentials and verify the selected backup independently before use.

1. Check the correct workspace and DigitalOcean inventory. Resolve state
   drift and import surviving unmanaged resources before proceeding. Run
   **push-apply** manually on main with `RECOVER`. Routine applies reject
   droplet creation. Both modes reject deletion or replacement of
   the droplet or DNS zone. Recovery rejects all deletes, requires a missing
   droplet and makes no SSH connection. OpenTofu restores
   managed DNS, firewall and host configuration. A green apply only means
   provisioning finished. Check both apex and www at multiple resolvers,
   stale AAAA records, delegation, mail records and ports 80/443.
2. In the authenticated DigitalOcean console match droplet ID and IP to
   the intended resource. Run `cloud-init status --wait`, inspect failures
   privately and confirm `/etc/hytky-recovery` says `pending`. Record keys
   directly from the console.

   ```bash
   for key in /etc/ssh/ssh_host_*_key.pub; do ssh-keygen -E sha256 -lf "$key"; done
   cat /etc/ssh/ssh_host_ed25519_key.pub
   ```

3. On the operator machine install the console-verified Ed25519 public key
   as a line beginning with `hytky.org ssh-ed25519` in known_hosts. Back up
   the file and replace only obsolete entries for this host and IP. Check
   `ssh -o StrictHostKeyChecking=yes -i ~/.ssh/id_rsa dettmann@hytky.org hostname`.
   Use `gh secret set BACKUP_SSH_FINGERPRINT --repo zeeket/hytky --env Production`
   to enter the full unpadded `SHA256:…` for the key negotiated by the
   release SSH action. Its algorithm can differ from local OpenSSH.
   Only use console-confirmed fingerprints. On mismatch stop, verify the
   endpoint and algorithm, and retry with the verified key. Never trust a
   network scan alone, disable checking or clear the pin.
4. Confirm only PostgreSQL is running and healthy on the target. Check
   `docker compose --env-file ../.env -f docker-compose.prod.tls-registry.yml ps -a`
   in `/opt/webapp/docker`. Confirm an empty application schema. If any data
   exists, stop and investigate. Keep the backup timer off.

## Restore and reopen

On the trusted operator machine, run the following for the latest Drive snapshot.

```bash
make restore-latest
```

Sign in with the backup Workspace account and unlock the offline identity
twice. To supply the Shared Drive ID directly use `make restore-latest DRIVE_ID=...`.
The command selects the newest UTC date in the visible daily filenames,
checks the download against Drive’s SHA-256, decrypts both layers locally
and sends the dump over pinned SSH. A private temporary directory holds
the plaintext dump until exit. The target must still be pending with
only PostgreSQL running and no user relations. Failure stops recovery
without falling back to an older snapshot. Check the target before retrying.

**For a planned replacement, the final local SQL snapshot may be newer.**
Choose exactly one restore method. Skip the following manual alternatives
if the latest Drive restore succeeded.

### Manual alternatives

Run in Bash. For a verified Drive archive, use the inspected disposable container from
the drill as the source. Keep the decryption identity off production.
Set `recovered` to that container name. For a final SQL snapshot, use
the tested file and verify its recorded checksum first. For the SQL drill
use a fresh local disposable container as the destination in place of SSH.

```bash
set -eo pipefail
target=(ssh -o StrictHostKeyChecking=yes -i "$HOME/.ssh/id_rsa" dettmann@hytky.org)
pg='cd /opt/webapp/docker && docker compose --env-file ../.env -f docker-compose.prod.tls-registry.yml exec -T postgres'
```

From Drive after the local restore drill

```bash
docker exec "${recovered:?}" pg_dump -Fc -U postgres postgres |
  "${target[@]}" "$pg pg_restore -U postgres -d postgres --single-transaction --exit-on-error"
```

Or from the final local copy created with the updated `make backup`

```bash
gzip -t "${sql:?}"
gzip -dc "$sql" |
  "${target[@]}" "$pg psql -X -U postgres -d postgres -v ON_ERROR_STOP=1 --single-transaction -f -"
```

On any pipeline failure keep writers offline and recheck target state.
Never blindly replay a partial restore. Compare counts, latest records,
constraints and `_prisma_migrations` with the rehearsed source.

### Verify and reopen after either method

Compare the migration history, row counts and recent records with expectations
before approving release. The first backup installation rebuilds local receipts
from Drive. Pending uploads lost with the old host cannot be recovered.

1. Confirm DNS convergence, available disk and swap, backup settings and
   the reviewed main commit. Approve cutover by writing its full commit SHA
   to `/etc/hytky-recovery` on the verified host with
   `printf '%s\n' "${sha:?}" | sudo tee /etc/hytky-recovery`.
   Use a new version tag at that exact commit, at or ahead of the checkout.
2. The pinned release checks images and migration history, runs pending
   migrations, starts writers and nginx-certbot, and checks HTTPS and
   events. Certbot requests a fresh certificate. Inspect nginx logs, DNS,
   challenge reachability and issuance limits if TLS fails. Check both
   hostnames and certificate expiry. A failed release can leave writers
   running. Fence them before rollback and reconcile new writes. Never
   switch DNS back to a stale database or prune volumes.
3. Confirm login, representative events, calendar and bot behavior. Verify
   both systemd timers. Repeat the Drive checks and verify
   the next **new** UTC archive by downloading and restoring it. Run a
   routine apply to confirm the pinned SSH and health checks. Record actual
   downtime, data loss and follow-up work before closing the incident.
