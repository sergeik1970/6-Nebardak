#!/bin/bash
# Paid refinement orders and closing a refunded subscription, for the owner
# (DEPLOY.md, «Заказы и возвраты»):
#
#   sudo bash infra/orders.sh               lists paid refinement orders, newest first
#   sudo bash infra/orders.sh close 1005    ends the access bought with order 1005
#
# Listing only reads. `close` is for a payment already returned in the Robokassa
# cabinet: it never moves money. psql runs inside the db container as the
# database owner, the way infra/update-server.sh and infra/backup do it.
set -Eeuo pipefail

cd "$(dirname "$0")/.."
ENV_FILE=${ENV_FILE:-.env.server}

fail() {
    printf '%s\n' "$*" >&2
    exit 1
}

usage() {
    fail 'Как пользоваться:
  sudo bash infra/orders.sh                     показать оплаченные заказы доработки
  sudo bash infra/orders.sh close НОМЕР_ЗАКАЗА  закрыть доступ по подписке после возврата денег'
}

compose() { docker compose --env-file "$ENV_FILE" -f docker-compose.yml "$@"; }

# Runs the SQL from stdin. The order number goes in as a psql variable, which
# psql quotes itself: it never becomes part of the SQL text.
db() {
    # shellcheck disable=SC2016 # expanded inside the db container
    compose exec -T db sh -c \
        'exec psql -X -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" "$@"' sh "$@"
}

# The aligned output of psql also shows control characters as codes, so nothing a
# client typed into the form can steer the terminal of the person reading it.
# Without a fixed width one long comment makes the line between orders as long.
list_orders() {
    db -x -t -P xheader_width=80 <<'SQL'
BEGIN TRANSACTION READ ONLY;
SELECT o."inv_id" AS "Заказ",
       to_char(o."paid_at" AT TIME ZONE 'Europe/Moscow', 'DD.MM.YYYY HH24:MI') AS "Оплачен (МСК)",
       CASE WHEN o."is_test" THEN 'ТЕСТОВЫЙ, денег не было' ELSE 'настоящий' END AS "Вид",
       COALESCE(u."email", NULLIF(o."user_email", ''), '—') AS "Почта аккаунта",
       CASE WHEN r."id" IS NULL THEN 'ещё не заполнена'
            WHEN r."contact" = '' THEN 'удалена по сроку хранения'
            ELSE 'получена ' || to_char(r."created_at" AT TIME ZONE 'Europe/Moscow', 'DD.MM.YYYY HH24:MI')
       END AS "Анкета",
       COALESCE(NULLIF(r."contact_name", ''), '—') AS "Имя",
       COALESCE(NULLIF(r."contact", ''), '—') AS "Телефон или Telegram",
       COALESCE(r."contact_time", '—') AS "Удобное время",
       COALESCE(CASE r."price_segment"
                    WHEN 'economy' THEN 'эконом'
                    WHEN 'middle' THEN 'средний'
                    WHEN 'premium' THEN 'премиум'
                END, '—') AS "Ценовой сегмент",
       COALESCE(regexp_replace(r."comment", '\s*[\r\n]+\s*', ' / ', 'g'), '—') AS "Комментарий"
FROM "payment_order" o
LEFT JOIN "designer_request" r ON r."order_id" = o."id"
LEFT JOIN "user" u ON u."id" = o."user_id"
WHERE o."product" = 'designer_service' AND o."status" = 'paid'
ORDER BY o."paid_at" DESC, o."inv_id" DESC;
COMMIT;
SQL
}

# What closing the order does. Every paid order adds a month to one end date, so
# closing takes one month back, but never earlier than now. An account may have
# paid again later: when the end date without those later months has already
# passed, the month of this order is over and there is nothing to take back.
# Shared by the preview and the change itself, so the two cannot disagree.
PLAN_SQL=$(
    cat <<'SQL'
WITH "plan" AS (
    SELECT o."id", o."inv_id", o."user_id", o."product", o."status", o."is_test",
           o."amount_kopecks", o."paid_at", o."access_closed_at",
           COALESCE(u."email", NULLIF(o."user_email", ''), '—') AS "email",
           s."active_until", s."auto_renew",
           CASE WHEN s."active_until" - later."months" * interval '1 month' > now()
                THEN GREATEST(s."active_until" - interval '1 month', now())
                ELSE s."active_until"
           END AS "new_until"
    FROM "payment_order" o
    LEFT JOIN "user" u ON u."id" = o."user_id"
    LEFT JOIN "subscription" s ON s."user_id" = o."user_id" AND s."is_test" = o."is_test"
    CROSS JOIN LATERAL (
        SELECT count(*)::integer AS "months" FROM "payment_order" p
        WHERE p."user_id" = o."user_id" AND p."is_test" = o."is_test"
          AND p."product" = 'subscription_month' AND p."status" = 'paid'
          AND p."access_closed_at" IS NULL
          AND (p."paid_at", p."inv_id") > (o."paid_at", o."inv_id")
    ) later
    WHERE o."inv_id" = :'inv_id'::bigint
)
SQL
)

order_state() {
    db -A -t -v inv_id="$1" <<SQL
BEGIN TRANSACTION READ ONLY;
$PLAN_SQL
SELECT CASE WHEN "product" <> 'subscription_month' THEN 'refinement'
            WHEN "status" <> 'paid' THEN 'unpaid'
            WHEN "access_closed_at" IS NOT NULL THEN 'closed'
            WHEN "active_until" IS NULL THEN 'no-access'
            ELSE 'open' END
FROM "plan";
COMMIT;
SQL
}

show_order() {
    db -x -t -v inv_id="$1" <<SQL
BEGIN TRANSACTION READ ONLY;
$PLAN_SQL
SELECT "inv_id" AS "Заказ",
       to_char("paid_at" AT TIME ZONE 'Europe/Moscow', 'DD.MM.YYYY HH24:MI') AS "Оплачен (МСК)",
       ("amount_kopecks" / 100.0)::numeric(12, 2) || ' ₽' AS "Сумма",
       CASE WHEN "is_test" THEN 'ТЕСТОВЫЙ, денег не было' ELSE 'настоящий' END AS "Вид",
       "email" AS "Почта аккаунта",
       to_char("active_until" AT TIME ZONE 'Europe/Moscow', 'DD.MM.YYYY HH24:MI')
           || CASE WHEN "active_until" <= now() THEN ' (уже закончился)' ELSE '' END AS "Доступ сейчас до",
       CASE WHEN "new_until" = "active_until" THEN 'не изменится: месяц этого заказа уже прошёл'
            WHEN "new_until" <= now() THEN 'закончится сразу'
            ELSE 'до ' || to_char("new_until" AT TIME ZONE 'Europe/Moscow', 'DD.MM.YYYY HH24:MI')
                || ' (оплачены другие месяцы)'
       END AS "Доступ после закрытия",
       CASE WHEN "auto_renew" THEN 'включено, будет выключено' ELSE 'выключено' END AS "Автопродление"
FROM "plan";
COMMIT;
SQL
}

# One transaction. The rows are locked in the order the API uses for a paid
# notification (the order, then the subscription), and the plan is read again
# after that, so a payment arriving meanwhile is not lost. The order stays paid:
# it is an accounting record, and a repeated notification then grants nothing.
close_order() {
    db -A -t -v inv_id="$1" <<SQL
BEGIN;
SELECT 'locked' FROM "payment_order" WHERE "inv_id" = :'inv_id'::bigint FOR UPDATE;
SELECT 'locked' FROM "subscription"
WHERE "user_id" = (SELECT "user_id" FROM "payment_order" WHERE "inv_id" = :'inv_id'::bigint)
FOR UPDATE;
$PLAN_SQL, "closed" AS (
    UPDATE "payment_order" o SET "access_closed_at" = now()
    FROM "plan" p
    WHERE o."id" = p."id" AND p."product" = 'subscription_month' AND p."status" = 'paid'
      AND p."access_closed_at" IS NULL AND p."active_until" IS NOT NULL
    RETURNING o."id"
), "ended" AS (
    UPDATE "subscription" s
    SET "active_until" = p."new_until", "auto_renew" = false, "updated_at" = now()
    FROM "plan" p JOIN "closed" c ON c."id" = p."id"
    WHERE s."user_id" = p."user_id"
    RETURNING s."active_until"
)
SELECT 'until ' || to_char("active_until" AT TIME ZONE 'Europe/Moscow', 'DD.MM.YYYY HH24:MI')
FROM "ended";
COMMIT;
SQL
}

NO_DATABASE='База не ответила, ничего не изменилось. Проверьте, что сайт запущен: DEPLOY.md, раздел 3, «Проверка».'

command=list
if [ $# -gt 0 ]; then
    [ $# -eq 2 ] && [ "$1" = close ] || usage
    command=close
    INV_ID=$2
    # The digits are listed one by one: a range may mean more in some locales.
    case "$INV_ID" in
        '' | 0* | *[!0123456789]*) fail 'Номер заказа — это только цифры, например 1005.' ;;
    esac
    [ "${#INV_ID}" -le 18 ] || fail 'Номер заказа слишком длинный.'
fi

[ -r "$ENV_FILE" ] || fail "Не читается $ENV_FILE. Запустите через sudo: sudo bash infra/orders.sh"

if [ "$command" = list ]; then
    orders=$(list_orders) || fail "$NO_DATABASE"
    if [ -n "$orders" ]; then
        printf '%s\n' "$orders"
    else
        echo 'Оплаченных заказов доработки пока нет.'
    fi
    exit 0
fi

state=$(order_state "$INV_ID") || fail "$NO_DATABASE"
case "$state" in
    open) ;;
    '') fail "Заказа №$INV_ID нет." ;;
    refinement) fail "Заказ №$INV_ID — доработка плана. Доступа по нему нет, закрывать нечего." ;;
    unpaid) fail "Заказ №$INV_ID не оплачен. Доступа по нему нет, закрывать нечего." ;;
    closed) fail "Доступ по заказу №$INV_ID уже закрыт." ;;
    no-access) fail "По заказу №$INV_ID доступа нет: аккаунт удалён или заказ тестовый, а магазин уже боевой." ;;
    *) fail "$NO_DATABASE" ;;
esac

show_order "$INV_ID" || fail "$NO_DATABASE"
echo
echo 'Эта команда не возвращает деньги. Сначала верните их в кабинете Робокассы.'
printf 'Чтобы закрыть доступ, введите номер заказа ещё раз (Enter — отмена): '
answer=
read -r answer || true
echo
[ "$answer" = "$INV_ID" ] || fail 'Отменено, ничего не изменилось.'

# The connection may also break right after COMMIT, so nothing is promised here.
result=$(close_order "$INV_ID") ||
    fail 'База не ответила. Запустите команду ещё раз: если доступ уже закрыт, она так и скажет.'
case "$result" in
    *'until '*)
        printf 'Готово. Заказ №%s закрыт: доступ до %s (МСК), автопродление выключено.\n' \
            "$INV_ID" "${result##*until }"
        ;;
    *) fail 'Заказ за это время изменился, ничего не закрыто. Запустите команду ещё раз.' ;;
esac
