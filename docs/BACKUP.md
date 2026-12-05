# Backup and recovery

The application does not take backups by itself, and the System screen says so. You need to back up two things, and they must be restored together:

1. **The PostgreSQL database.** It holds all records, the audit trail and the financial ledger.
2. **The document store** (`STORAGE_DIR`). It holds uploaded files. The database keeps their metadata, hashes and storage keys.

## Recommended schedule

| What | How | Frequency | Keep |
|---|---|---|---|
| Database: full | `pg_dump -Fc` | daily | 30 daily, 12 monthly |
| Database: point-in-time | WAL archiving (`archive_mode=on`), or managed-database PITR | continuous | 7–14 days |
| Documents | `rsync`/object-storage sync of `STORAGE_DIR` with versioning | daily, after the DB dump | same as database |
| Off-site copy | encrypted copy of both to a different region or provider | daily | 30 days |

## Commands

```bash
# Database dump (custom format, compressed)
pg_dump -Fc --no-owner "$DATABASE_URL" > aiec-$(date +%F).dump

# Documents
tar -czf aiec-docs-$(date +%F).tgz -C "$STORAGE_DIR" .

# Docker Compose variant
docker compose exec -T db pg_dump -Fc -U aiec aiec > aiec-$(date +%F).dump
docker run --rm -v sales-force_storage:/s -v "$PWD":/b alpine tar -czf /b/aiec-docs-$(date +%F).tgz -C /s .
```

## Restore

```bash
# 1. Stop the api and worker so nothing writes during the restore
# 2. Restore into an EMPTY database
createdb aiec_restore
pg_restore --no-owner -d aiec_restore aiec-YYYY-MM-DD.dump
# 3. Restore documents into STORAGE_DIR
tar -xzf aiec-docs-YYYY-MM-DD.tgz -C "$STORAGE_DIR"
# 4. Point DATABASE_URL at the restored database and start the api; check
#    /api/health and Administration → System (migrations count, failed events)
```

The append-only triggers (audit, approvals, ledger) are part of the schema, so `pg_restore` recreates them. Restore into an empty database. Never "fix" history by disabling triggers.

## Recovery targets

These are suggested defaults; agree final values with the business:

- **RPO** (maximum data loss): 15 minutes with WAL/PITR, 24 hours with daily dumps only.
- **RTO** (time to restore): under 2 hours for a single-server deployment.

## Test restores

At least quarterly, restore the latest backup into a scratch database and storage directory. Then:

- Sign in and open a project with documents.
- Run the Collections and Commission ledger reports.
- Check that the totals match production.

Record the date and result.
