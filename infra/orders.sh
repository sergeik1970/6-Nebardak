#!/bin/bash
# Paid refinement orders, their second receipt and closing a refunded
# subscription, for the owner (DEPLOY.md, «Заказы и возвраты»):
#
#   sudo bash infra/orders.sh               lists paid refinement orders, newest first
#   sudo bash infra/orders.sh done 1005     order 1005 is finished: send the second receipt
#   sudo bash infra/orders.sh close 1005    ends the access bought with order 1005
#
# Listing only reads. `done` only marks the order: the API sends the receipt
# (nest/src/payments/final-receipts.service.ts). `close` is for a payment already
# returned in the Robokassa cabinet: it never moves money. psql runs inside the db container as the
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
  sudo bash infra/orders.sh done НОМЕР_ЗАКАЗА   доработка передана клиенту: отправить второй чек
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
       CASE WHEN o."is_test" OR o."receipt_method" IS DISTINCT FROM 'full_prepayment'
                THEN 'сайт его не отправляет'
            WHEN o."final_receipt_status" IS NULL
                THEN 'когда передадите результат: sudo bash infra/orders.sh done ' || o."inv_id"
            WHEN o."final_receipt_status" = 'waiting' THEN 'ждёт отправки'
            WHEN o."final_receipt_status" = 'sent' THEN 'отправлен, Робокасса его регистрирует'
            WHEN o."final_receipt_status" = 'done' THEN 'готов'
            WHEN o."final_receipt_status" = 'refused' THEN 'Робокасса отказала'
            ELSE 'отправлен, подтверждения нет'
       END || COALESCE(' (' || o."final_receipt_note" || ')', '') AS "Второй чек",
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

# Whether the second receipt of the order may be queued, shared by the question
# and the change. The API marks an order "unknown" just before it sends: for two
# minutes the answer may still be on its way.
RECEIPT_STATE_SQL=$(
    cat <<'SQL'
CASE WHEN "product" <> 'designer_service' THEN 'subscription'
     WHEN "status" <> 'paid' THEN 'unpaid'
     WHEN "is_test" THEN 'test'
     WHEN "receipt_method" IS DISTINCT FROM 'full_prepayment' THEN 'no-prepayment'
     WHEN "final_receipt_status" = 'unknown'
          AND "final_receipt_checked_at" > now() - interval '2 minutes' THEN 'busy'
     ELSE COALESCE("final_receipt_status", 'open') END
SQL
)

receipt_state() {
    db -A -t -v inv_id="$1" <<SQL
BEGIN TRANSACTION READ ONLY;
SELECT $RECEIPT_STATE_SQL FROM "payment_order" WHERE "inv_id" = :'inv_id'::bigint;
COMMIT;
SQL
}

show_receipt() {
    db -x -t -v inv_id="$1" <<'SQL'
BEGIN TRANSACTION READ ONLY;
SELECT "inv_id" AS "Заказ",
       to_char("paid_at" AT TIME ZONE 'Europe/Moscow', 'DD.MM.YYYY HH24:MI') AS "Оплачен (МСК)",
       ("amount_kopecks" / 100.0)::numeric(12, 2) || ' ₽' AS "Сумма",
       "user_email" AS "Чек придёт на"
FROM "payment_order" WHERE "inv_id" = :'inv_id'::bigint;
COMMIT;
SQL
}

# A refused receipt is repeated under a new number: Robokassa keeps the old one
# as failed. An unanswered one keeps its number, so that Robokassa can tell it is
# the same receipt.
queue_receipt() {
    db -A -t -v inv_id="$1" <<SQL
UPDATE "payment_order"
SET "completed_at" = COALESCE("completed_at", now()),
    "final_receipt_id" = CASE WHEN "final_receipt_status" = 'unknown' THEN "final_receipt_id"
                              ELSE nextval('payment_order_inv_id_seq') END,
    "final_receipt_status" = 'waiting',
    "final_receipt_note" = NULL,
    "final_receipt_checked_at" = NULL
WHERE "inv_id" = :'inv_id'::bigint
  AND $RECEIPT_STATE_SQL IN ('open', 'refused', 'unknown')
RETURNING 'queued';
SQL
}

# Whether the running API sends receipts, by its own rules. While payments are off
# nothing would pick the mark up, so no receipt may be promised.
site_receipts() {
    compose exec -T nest node -e '
        const config = require("./dist/src/config/payments.config").getPaymentsConfig();
        console.log(!config || config.testMode ? "payments-off" : config.receipt ? "on" : "receipts-off");
    ' </dev/null
}

confirm() {
    printf '%s, введите номер заказа ещё раз (Enter — отмена): ' "$1"
    answer=
    read -r answer || true
    echo
    [ "$answer" = "$INV_ID" ] || fail 'Отменено, ничего не изменилось.'
}

NO_DATABASE='База не ответила, ничего не изменилось. Проверьте, что сайт запущен: DEPLOY.md, раздел 3, «Проверка».'

command=list
if [ $# -gt 0 ]; then
    [ $# -eq 2 ] || usage
    case "$1" in close | done) command=$1 ;; *) usage ;; esac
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

if [ "$command" = done ]; then
    warning=
    state=$(receipt_state "$INV_ID") || fail "$NO_DATABASE"
    case "$state" in
        open) ;;
        refused) warning='Робокасса не приняла прошлый чек. Отправляйте новый, когда причина устранена.' ;;
        unknown)
            warning='Чек уже отправляли, но Робокасса его не подтвердила. Сначала найдите заказ
в кабинете Робокассы: если второй чек там есть, повторять его нельзя.'
            ;;
        '') fail "Заказа №$INV_ID нет." ;;
        subscription) fail "Заказ №$INV_ID — подписка. По ней один чек, второй не нужен." ;;
        unpaid) fail "Заказ №$INV_ID не оплачен, второй чек не нужен." ;;
        test) fail "Заказ №$INV_ID тестовый: денег не было, чеков по нему нет." ;;
        no-prepayment)
            fail "По заказу №$INV_ID сайт не отправлял первый чек, на предоплату. Второй тоже не отправит."
            ;;
        busy) fail 'Сайт прямо сейчас отправляет этот чек. Запустите команду ещё раз через пару минут.' ;;
        waiting) fail "Заказ №$INV_ID уже отмечен, чек ждёт отправки." ;;
        sent) fail "Чек по заказу №$INV_ID уже отправлен, Робокасса его регистрирует." ;;
        done) fail "Второй чек по заказу №$INV_ID уже готов." ;;
        *) fail "$NO_DATABASE" ;;
    esac

    site=$(site_receipts) ||
        fail 'Сервер сайта не ответил, ничего не изменилось. Проверьте, что сайт запущен: DEPLOY.md, раздел 3, «Проверка».'
    case "$site" in
        on) ;;
        receipts-off) fail 'Сайт не отправляет чеки (ROBOKASSA_TAX=off): второй чек пробивает компания. Ничего не изменилось.' ;;
        *) fail 'Настоящая оплата на сайте выключена, поэтому чек не уйдёт. Включите её и повторите команду. Ничего не изменилось.' ;;
    esac

    show_receipt "$INV_ID" || fail "$NO_DATABASE"
    echo
    [ -z "$warning" ] || printf '%s\n\n' "$warning"
    echo 'Клиент получит второй чек, на полный расчёт. Отменить его отсюда нельзя.'
    echo 'Не продолжайте, если результат ещё не передан или вы вернули деньги.'
    confirm 'Чтобы отправить чек'

    result=$(queue_receipt "$INV_ID") ||
        fail 'База не ответила. Запустите команду ещё раз: если заказ уже отмечен, она так и скажет.'
    [ "$result" = queued ] ||
        fail 'Заказ за это время изменился, чек не отправлен. Запустите команду ещё раз.'
    printf 'Готово. Сайт отправит второй чек по заказу №%s в течение 10 минут.\n' "$INV_ID"
    echo 'Проверить: sudo bash infra/orders.sh, строка «Второй чек».'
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
confirm 'Чтобы закрыть доступ'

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
