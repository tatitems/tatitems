#!/bin/sh
# Sauvegarde quotidienne de la base et des fichiers joints du TMS (cron : 30 2 * * * /opt/tati-tms/backup.sh).
# Garde 14 jours sur le VPS. Copier aussi ces fichiers hors du VPS (sinon une panne du VPS les emporte).
set -eu
umask 077 # sauvegardes lisibles par root seulement
DIR=/opt/tati-tms/backups
mkdir -p "$DIR"
cd /opt/tati-tms
docker compose exec -T db pg_dump -U tms -d tati_tms -Fc > "$DIR/tati_tms_$(date +%Y%m%d_%H%M).dump"
docker compose exec -T app tar -czf - -C /data/uploads . > "$DIR/uploads_$(date +%Y%m%d_%H%M).tgz"
find "$DIR" \( -name 'tati_tms_*.dump' -o -name 'uploads_*.tgz' \) -mtime +14 -delete
