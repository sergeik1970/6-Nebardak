#!/bin/bash
# Rebuild and restart the site on the server (DEPLOY.md, §4), in one command:
#
#   cd /root/6-Nebardak && sudo bash infra/update-server.sh
#
# 1. checks the checkout is clean and .env.server is in place;
# 2. dumps the database to /var/backups/stylefinder before anything changes;
# 3. pulls the branch fast-forward only (never merges on the server);
# 4. builds the images, runs db-roles, migrations, db-roles again;
# 5. restarts the services and checks the site and the API.
#
# On failure it stops and prints how to go back to the previous release.
# Secrets stay in .env.server: the script never prints them.
set -Eeuo pipefail

cd "$(dirname "$0")/.."
ENV_FILE=${ENV_FILE:-.env.server}
SITE_URL=${SITE_URL:-https://stilfanya.ru}
BACKUP_DIR=${BACKUP_DIR:-/var/backups/stylefinder}

step() { printf '\n==> %s\n' "$*"; }
compose() { docker compose --env-file "$ENV_FILE" -f docker-compose.yml "$@"; }
# Git runs as the checkout's owner: root would trip git's ownership check and
# lose the owner's GitHub access.
OWNER=$(stat -c %U .)
repo() { if [ "$OWNER" = root ]; then git "$@"; else sudo -u "$OWNER" git "$@"; fi; }

PREVIOUS_RELEASE_SHA=$(repo rev-parse HEAD)
trap 'status=$?; printf "\n!! Обновление остановилось (код %s).\n" "$status"
printf "   Сайт мог остаться на старой версии: проверьте %s.\n" "$SITE_URL"
printf "   Вернуться к прошлому релизу: DEPLOY.md, раздел 6 (git checkout %s).\n" "$PREVIOUS_RELEASE_SHA"' ERR

step "Проверка"
[ "$(id -u)" -eq 0 ] || { echo "Запустите через sudo: sudo bash infra/update-server.sh"; exit 1; }
[ -f "$ENV_FILE" ] || { echo "Нет $ENV_FILE в $(pwd): без него сайт не собрать."; exit 1; }
if [ -n "$(repo status --porcelain --untracked-files=no)" ]; then
    echo "На сервере изменены файлы проекта (git status). Обновление их не перезапишет:"
    repo status --short --untracked-files=no
    exit 1
fi
printf 'Ветка: %s\nТекущий релиз: %s\n' "$(repo branch --show-current)" "$PREVIOUS_RELEASE_SHA"

step "Резервная копия базы"
install -d -m 700 "$BACKUP_DIR"
BACKUP_FILE="$BACKUP_DIR/stylefinder-$(date -u +%Y%m%dT%H%M%SZ).dump"
compose exec -T db sh -c 'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' >"$BACKUP_FILE"
chmod 600 "$BACKUP_FILE"
test -s "$BACKUP_FILE"
compose exec -T db pg_restore --list <"$BACKUP_FILE" >/dev/null
printf 'Копия: %s (%s)\n' "$BACKUP_FILE" "$(du -h "$BACKUP_FILE" | cut -f1)"

step "Новый код"
repo pull --ff-only
NEW_RELEASE_SHA=$(repo rev-parse HEAD)
if [ "$NEW_RELEASE_SHA" = "$PREVIOUS_RELEASE_SHA" ]; then
    echo "Новых коммитов нет: пересобираю ту же версию."
fi
repo log --oneline -1

step "Сборка"
compose config --quiet
compose --profile tools build db caddy next nest smtp-relay robokassa-relay migrate

step "База: роли и миграции"
compose up -d db
compose --profile tools run --rm db-roles
compose --profile tools run --rm migrate
compose --profile tools run --rm db-roles

step "Запуск"
compose up -d --no-build --remove-orphans
compose ps

step "Проверка сайта"
ok=true
for path in / /api/health/live /api/health/ready; do
    # The API needs a few seconds after a restart.
    for _ in $(seq 1 12); do
        if curl -fsS -m 10 -o /dev/null "$SITE_URL$path"; then break; fi
        sleep 5
    done
    if curl -fsS -m 10 -o /dev/null "$SITE_URL$path"; then
        printf '  OK    %s\n' "$path"
    else
        printf '  ОШИБКА %s\n' "$path"
        ok=false
    fi
done

trap - ERR
if [ "$ok" = true ]; then
    printf '\nГотово: %s -> %s\n' "$PREVIOUS_RELEASE_SHA" "$NEW_RELEASE_SHA"
else
    printf '\nСайт отвечает не полностью. Журналы:\n'
    printf '  sudo docker compose --env-file %s -f docker-compose.yml logs --tail=100 caddy next nest db\n' "$ENV_FILE"
    printf 'Прошлый релиз: %s, копия базы: %s\n' "$PREVIOUS_RELEASE_SHA" "$BACKUP_FILE"
    exit 1
fi
