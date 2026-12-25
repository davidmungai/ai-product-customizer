#!/usr/bin/env bash
# Encrypted database backup (Shopify PCD: "encrypt your data backups").
#
# Usage:
#   BACKUP_ENCRYPTION_KEY='<passphrase from your secret manager>' scripts/backup-encrypted.sh
#   # optional: DATABASE_URL=postgres://... for Postgres, BACKUP_DIR=./backups to change target
#
# - SQLite: consistent snapshot via `sqlite3 .backup`, then AES-256-CBC
#   (PBKDF2, 200k iterations, salted) with openssl.
# - Postgres (DATABASE_URL starts with postgres): pg_dump | gzip | openssl enc.
# Keep BACKUP_ENCRYPTION_KEY in a secret manager, never next to the backups.
# Restore: openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 \
#            -pass env:BACKUP_ENCRYPTION_KEY -in <file>.enc -out restored.sqlite
set -euo pipefail

DB_FILE="${DB_FILE:-prisma/dev.sqlite}"
BACKUP_DIR="${BACKUP_DIR:-backups}"
: "${BACKUP_ENCRYPTION_KEY:?Set BACKUP_ENCRYPTION_KEY (passphrase) to encrypt backups}"

mkdir -p "$BACKUP_DIR"
chmod 700 "$BACKUP_DIR" 2>/dev/null || true
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"

if [[ "${DATABASE_URL:-}" == postgres* ]]; then
  OUT="$BACKUP_DIR/db-$STAMP.sql.gz.enc"
  pg_dump "$DATABASE_URL" | gzip -9 | \
    openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass env:BACKUP_ENCRYPTION_KEY -out "$OUT"
else
  OUT="$BACKUP_DIR/db-$STAMP.sqlite.enc"
  TMP="$(mktemp)"
  trap 'rm -f "$TMP"' EXIT
  sqlite3 "$DB_FILE" ".backup '$TMP'"
  openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt \
    -pass env:BACKUP_ENCRYPTION_KEY -in "$TMP" -out "$OUT"
fi

chmod 600 "$OUT"
echo "Encrypted backup written: $OUT ($(wc -c < "$OUT" | tr -d ' ') bytes)"
