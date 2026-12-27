#!/bin/sh
# Nightly database backup (PLAN.md section 15.3): one compressed pg_dump to R2, keeping the
# last 7 daily and 4 weekly (Sunday) copies. Settings come from the compose service: PGHOST,
# PGUSER, PGDATABASE, PGPASSWORD, BACKUP_BUCKET and the RCLONE_CONFIG_R2_* variables.
#
# Restore (docs in infra/host/setup.md):
#   rclone cat r2:$BACKUP_BUCKET/backups/daily/<date>.dump | pg_restore --clean --if-exists -d openhood
set -eu

DAY=$(date -u +%F)
DAILY="r2:${BACKUP_BUCKET}/backups/daily"
WEEKLY="r2:${BACKUP_BUCKET}/backups/weekly"

pg_dump --format=custom --compress=9 --no-owner > /tmp/db.dump
SIZE=$(wc -c < /tmp/db.dump)
# A dump this small has no tables in it: stop before it replaces a good copy.
if [ "$SIZE" -lt 1024 ]; then
  echo "backup: dump is only $SIZE bytes, not uploading" >&2
  exit 1
fi

rclone copyto /tmp/db.dump "$DAILY/$DAY.dump"
if [ "$(date -u +%u)" = "7" ]; then
  rclone copyto /tmp/db.dump "$WEEKLY/$DAY.dump"
fi
rm -f /tmp/db.dump

# Names are dates, so name order is age order: delete all but the newest N.
prune() {
  rclone lsf --files-only "$1" | sort -r | tail -n +"$(($2 + 1))" | while read -r old; do
    rclone deletefile "$1/$old"
    echo "backup: removed $1/$old"
  done
}
prune "$DAILY" 7
prune "$WEEKLY" 4

echo "backup: $DAY.dump uploaded ($SIZE bytes)"
