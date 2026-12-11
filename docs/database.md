# Database migrations and upgrades

How Vectora OS changes its Postgres schema on start and how to upgrade safely. Decisions: VX-ADR-24 (Drizzle), VX-ADR-25 (migrations at startup), VX-ADR-26 (pg-boss schema); spec v0.4 §8.

## Upgrading

```bash
cd deploy
docker compose pull      # or: docker compose build
docker compose up -d
```

On start, before the API and the job queue come up, the `vectora` container:

1. takes a Postgres advisory lock, so only one process migrates at a time; others wait (up to `VECTORA_MIGRATE_LOCK_TIMEOUT`);
2. checks where the schema stands. A database **newer** than the image (downgrade) or an applied migration that was **edited** stops the process with exit code 3 and a message saying what to do. Nothing is changed;
3. if there is something to migrate and the database is not empty, writes a backup: `pg_dump` (custom format, zstd) into `/data/backups/pre-migrate-<from>-to-<to>-<UTC time>.dump` in the `vectora-data` volume, mode `0600`. After a successful upgrade the last 3 such backups are kept; while an upgrade keeps failing, none is deleted;
4. applies the SQL migrations in one transaction (a failure rolls them back; the backup stays), then the job queue schema (`pgboss`).

A fresh install (no Vectora schema and no tables of any kind) has nothing to back up and skips step 3. The upgrade waits for the backup: on an 800 MB database it took about 10 s (see VX-ADR-25 for measurements), and the container reports healthy only afterwards.

### A long upgrade

The HTTP server, and with it `/api/health`, comes up only after the backup and the migrations. On a big database, or while another process holds the migration lock, that can take minutes. The image's healthcheck allows for it: for the first 10 minutes (`start_period`) failed checks do not count, and the container stays `starting` instead of turning `unhealthy`; meanwhile it is probed every 2 s (`start_interval`), so a normal start is healthy within seconds. `docker compose up --wait` and `depends_on: condition: service_healthy` wait through all of it.

Watch the progress in the logs:

```bash
docker compose logs -f vectora
```

```text
pre-migration backup in progress: 412.3 MB, 20 s
still waiting (30 s of 600 s) for another process to finish migrating the database
```

The backup reports the size of the dump written so far every 10 s; a process waiting for the lock (or `ROLE=api` waiting for the schema) repeats "still waiting" every 15 s. Neither prints table names or data.

If your database needs more than 10 minutes, raise the start period for the `vectora` service in your compose file:

```yaml
services:
  vectora:
    healthcheck:
      start_period: 30m
      start_interval: 2s
```

Docker Engine 25 or newer is the minimum supported version. Older engines ignore the start interval and probe every 30 s during the start period, so the container reports healthy up to 30 s later; they reject `start_interval` in a compose file.

### ROLE=worker

The healthcheck asks the HTTP API, and a process with `ROLE=worker` does not serve it, so it would turn `unhealthy` after the start period even when it works. Until the worker gets a healthcheck of its own, turn it off for worker containers:

```yaml
services:
  vectora-worker:
    image: vectora:local # the same image, depends_on, volumes and environment as `vectora`
    environment:
      DATABASE_URL: postgres://vectora:${POSTGRES_PASSWORD:-vectora}@postgres:5432/vectora
      ROLE: worker
    healthcheck:
      disable: true
```

## When the upgrade stops

| Message | What to do |
| --- | --- |
| `Not enough free space for the pre-migration backup` | Free the space it names (old dumps live in `/data/backups`) and start again. Or, knowingly, set `VECTORA_MIGRATE_BACKUP=off`. |
| `pg_dump failed …` | Read the pg_dump error; nothing was migrated. |
| `The database schema is newer than this Vectora build` | You started an older image on a newer database. Downgrading is not supported: start the newer image again, or restore the pre-upgrade backup with its image (below). |
| `Migration … was changed after it had been applied` | The image does not match the database's history. Use the image the database was migrated by. |
| `Another Vectora process has been migrating …` | Another container holds the lock. Check its logs; the lock is released when its connection closes. |

## Backup and restore

```bash
docker compose exec vectora vectora backup
# /data/backups/backup-20261211T153000Z
```

A backup is a folder in the data volume: the database as `pg_dump` writes it, the API tokens (`api-tokens.json`) and a manifest. The server keeps running meanwhile. It holds every row of the instance and the hashes of passwords and tokens, so only its owner may read it. **A backup in the same volume is lost with the volume**: copy it elsewhere, and delete old ones yourself.

```bash
docker compose cp vectora:/data/backups/backup-20261211T153000Z ./
```

To go back to a backup, stop the server and restore:

```bash
docker compose stop vectora
docker compose run --rm vectora vectora restore backup-20261211T153000Z
docker compose up -d
```

- The backup is loaded into a new database next to the current one and checked there. Only then do the two change places, so a backup that is damaged, newer than the image or not of Vectora changes nothing.
- The current data is saved first, as `pre-restore-…`. `--no-backup` skips that, for a database that can no longer be dumped.
- It asks before it replaces anything; `--yes` is for scripts.
- Everyone signs in again. Passwords and API tokens are those of the backup: **a token revoked or a password changed since then works again as it did**, so repeat what you did for security.
- A backup of an older version is fine: the server migrates it when it starts.

On a new machine, start only Postgres and give the restore the folder you copied:

```bash
docker compose up -d --wait postgres
docker compose run --rm -v ./backup-20261211T153000Z:/backup:ro vectora vectora restore /backup
docker compose up -d
```

The folder must be readable by the container's user (uid 1000). The database user needs the right to create databases, as the one in the compose file has.

### The backup made before an upgrade

It is a bare dump, and `restore` takes it as well. Use the image of the version you go back to:

```bash
docker compose stop vectora
docker compose run --rm vectora vectora restore pre-migrate-….dump
```

## Running migrations by hand

```bash
docker compose run --rm vectora node migrate.js            # migrate now: same lock, checks and backup
docker compose run --rm vectora node migrate.js --status   # show where the schema stands
```

## Processes and database rights

| `ROLE` | On start |
| --- | --- |
| `all` (default), `worker` | migrate under the lock |
| `api` | never migrates: waits until the schema matches the image (`VECTORA_MIGRATE_WAIT`), then starts. Needs no DDL: `USAGE` on the `drizzle` and `pgboss` schemas, `SELECT` on their version tables and DML on the data. |

The migration lock is a session lock: point `DATABASE_URL` at Postgres directly, not through PgBouncer in transaction pooling mode.

`pg_dump` connects with the same TLS strictness as the app: `sslmode=prefer|require|verify-ca` and `ssl=true` (which node-pg verifies fully) become `verify-full` against the system CAs, or against `sslrootcert` when given. A database with a self-signed certificate needs `sslrootcert=<file>` in `DATABASE_URL`, or `sslmode=no-verify` to encrypt without verification.

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `VECTORA_MIGRATE_BACKUP` | `on` | `off` migrates without the pre-migration backup (a warning is logged) |
| `VECTORA_MIGRATE_LOCK_TIMEOUT` | `600` | seconds to wait for another process holding the migration lock |
| `VECTORA_MIGRATE_WAIT` | `300` | seconds `ROLE=api` waits for a worker to migrate |
| `VECTORA_DATA_DIR` | `/data` in the image | backups go to `$VECTORA_DATA_DIR/backups` |

## For developers

- Schema: `packages/db/src/schema`; generate a migration with `pnpm nx run db:generate` and review the SQL in `packages/db/drizzle`. Never edit a migration that has been merged: add a new one.
- Every migration must work as an upgrade from the previous release (N-1 → N); CI starts the image of the base branch, then the PR image, on the same volume.
