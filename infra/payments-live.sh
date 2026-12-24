#!/bin/bash
# Switches Robokassa from test to live payments (DEPLOY.md, «Боевой режим»):
#
#   cd /root/6-Nebardak && sudo bash infra/payments-live.sh
#
# 1. asks for the tax settings of the receipts and the shop's two live passwords;
# 2. checks them with Robokassa in a throwaway container: the running site keeps
#    its settings, nobody is charged;
# 3. after «да» saves them to .env.server (a copy stays beside it) and restarts
#    the API; a dropped connection does not stop it half way;
# 4. puts the old settings back when the API does not come up in live mode.
#
# Only for the first switch, from working test payments. Passwords are typed
# blind and never printed. Do not go back to test mode after real payments: the
# site would refuse Robokassa's notifications about them.
set -Eeuo pipefail

cd "$(dirname "$0")/.."
ENV_FILE=${ENV_FILE:-.env.server}
SITE_URL=${SITE_URL:-https://stilfanya.ru}
LOG_DIR=${LOG_DIR:-/var/log}
PAUSE=${PAUSE:-5}

# Compose prefers the shell's variables to those of the settings file.
unset PAYMENTS_ENABLED NEXT_PUBLIC_PAYMENTS_ENABLED ${!ROBOKASSA_@}

# Readable by the owner only: the settings with the new passwords live here.
WORK=$(mktemp -d)
CANDIDATE=$WORK/env
trap 'rm -rf "$WORK"' EXIT

fail() {
    printf '\n%s\n' "$*" >&2
    exit 1
}
unchanged() { fail "$* Ничего не изменено."; }
trap 'fail "Что-то пошло не так (строка $LINENO). Пришлите это сообщение разработчику."' ERR

compose() {
    local env_file=$1
    shift
    docker compose --env-file "$env_file" -f docker-compose.yml "$@"
}

# A setting as Compose reads it: without quotes or a comment after the value.
setting() {
    tr -d '\r' <"$ENV_FILE" |
        sed -nE "s/^(export[[:space:]]+)?$1=//p" | tail -n 1 |
        sed -E "s/^'([^']*)'.*/\1/; t; s/^\"([^\"]*)\".*/\1/; t; s/[[:space:]]+#.*//; s/[[:space:]]+\$//"
}

# menu «question» value=label...: prints the value of the chosen line.
menu() {
    local question=$1 answer index
    shift
    printf '\n%s\n' "$question" >&2
    for ((index = 1; index <= $#; index++)); do
        printf '  %s) %s\n' "$index" "${!index#*=}" >&2
    done
    while read -rp "Номер: " answer; do
        if [[ $answer =~ ^[1-9]$ ]] && ((answer <= $#)); then
            printf '%s' "${!answer%%=*}"
            return
        fi
        printf 'Введите число от 1 до %s.\n' "$#" >&2
    done
    return 1
}

password() {
    local value LC_ALL=C
    while read -rsp "$1: " value; do
        printf '\n' >&2
        case "$value" in
            '') printf 'Пусто. Вставьте пароль ещё раз.\n' >&2 ;;
            *[!\ -~]* | *[\'\\\ ]*)
                printf 'В пароле пробел, кавычка, обратная черта или русская буква. Скопируйте его ещё раз.\n' >&2
                ;;
            *)
                printf '%s' "$value"
                return
                ;;
        esac
    done
    return 1
}

# write_candidate HASH: the current settings with the live ones in their place.
write_candidate() {
    grep -vE '^(export[[:space:]]+)?(PAYMENTS_ENABLED|NEXT_PUBLIC_PAYMENTS_ENABLED|ROBOKASSA_(TEST_MODE|PASSWORD1|PASSWORD2|HASH|SNO|TAX|RECURRING_ENABLED))=' \
        "$ENV_FILE" >"$CANDIDATE"
    [ -z "$(tail -c 1 "$CANDIDATE")" ] || echo >>"$CANDIDATE"
    printf '%s\n' \
        PAYMENTS_ENABLED=true \
        NEXT_PUBLIC_PAYMENTS_ENABLED=true \
        ROBOKASSA_TEST_MODE=false \
        "ROBOKASSA_PASSWORD1='$PASSWORD1'" \
        "ROBOKASSA_PASSWORD2='$PASSWORD2'" \
        "ROBOKASSA_HASH=$1" \
        "ROBOKASSA_SNO=$SNO" \
        "ROBOKASSA_TAX=$TAX" \
        ROBOKASSA_RECURRING_ENABLED=false >>"$CANDIDATE"
}

# The site's own code builds the payment link and signs the status request, so
# what is checked here is what clients will send, the receipt included.
# shellcheck disable=SC2016 # JavaScript, not shell
CHECK='
const { getPaymentsConfig } = require("./dist/src/config/payments.config");
const robokassa = require("./dist/src/payments/robokassa");
const { PAYMENT_PRODUCTS } = require("./dist/src/payments/products");
const { RelayRobokassaTransport } = require("./dist/src/payments/robokassa-transport");
const say = (...words) => console.log(words.join(" "));
const main = async () => {
    let config;
    try {
        config = getPaymentsConfig();
    } catch (error) {
        return say("CONFIG", error.message);
    }
    say("MODE", config.testMode ? "test" : "live");
    const [, what, invId] = process.argv;
    if (what === "links") {
        const product = PAYMENT_PRODUCTS.subscription_month;
        const hashes = ["sha256", "md5", "sha1", "sha384", "sha512"];
        for (const [pair, password1] of [["straight", config.password1], ["swapped", config.password2]])
            for (const algorithm of [config.hash, ...hashes.filter((name) => name !== config.hash)])
                say("LINK", pair, algorithm, robokassa.buildPaymentUrl({
                    algorithm,
                    merchantLogin: config.merchantLogin,
                    password1,
                    kopecks: product.amountKopecks,
                    invId,
                    description: product.description,
                    testMode: config.testMode,
                    receiptJson: robokassa.buildReceipt(config.receipt, {
                        name: product.description,
                        kopecks: product.amountKopecks,
                    }),
                    recurring: false,
                    shp: { Shp_product: product.id },
                }));
        return;
    }
    const relay = new RelayRobokassaTransport(config.relayHost, config.relayPort);
    for (const [name, password2] of [["STATE", config.password2], ["CONTROL", "wrong" + config.password2]])
        say(name, await ask(relay, config, password2, invId));
};
const ask = async (relay, config, password2, invoiceId) => {
    let failure;
    for (let attempt = 0; attempt < 3; attempt += 1)
        try {
            const answer = await relay.postForm(
                robokassa.ROBOKASSA_OP_STATE_PATH,
                robokassa.buildOpStateForm({
                    algorithm: config.hash,
                    merchantLogin: config.merchantLogin,
                    password2,
                    invoiceId,
                }),
            );
            const code = /<Result>\s*<Code>\s*(\d+)/.exec(answer.body);
            if (code) return code[1];
            failure = "HTTP" + answer.status;
        } catch (error) {
            failure = error.code || "ERROR";
        }
    return failure;
};
main();
'
# Far above any number the site gives out. Both checks use it: once the payment
# page has opened, Robokassa knows this invoice and must check the signature.
INVOICE=9$(date +%s)
check() {
    compose "$CANDIDATE" run --rm --no-deps -T nest node -e "$CHECK" "$1" "$INVOICE" \
        </dev/null 2>"$WORK/log" || {
        tail -n 5 "$WORK/log" >&2
        unchanged "Не удалось запустить проверку."
    }
}

# What the payment page says: ok, Robokassa's error number, or nothing at all
# after three tries.
page_answer() {
    local answer=
    for _ in 1 2 3; do
        answer=$(curl -sL -m 30 "$1" </dev/null 2>/dev/null |
            grep -oE '"error":null|"code":[0-9]+' | head -n 1 |
            sed 's/"error":null/ok/; s/"code"://') || true
        [ -z "$answer" ] || break
        sleep "$PAUSE"
    done
    printf '%s' "$answer"
}

running_mode() {
    compose "$ENV_FILE" exec -T nest printenv ROBOKASSA_TEST_MODE </dev/null 2>/dev/null | tr -d '\r' || true
}
site_answers() { curl -fsS -m 10 -o /dev/null "$SITE_URL/api/payments/products" </dev/null 2>/dev/null; }

[ "$(id -u)" -eq 0 ] || fail "Запустите через sudo: sudo bash infra/payments-live.sh"
[ -f "$ENV_FILE" ] || fail "Нет $ENV_FILE в $(pwd)."
[ "$(setting AUTH_ENABLED)" = true ] || unchanged "Аккаунты на сайте выключены, а без них оплату включать нельзя."
SHOP=$(setting ROBOKASSA_MERCHANT_LOGIN)
[ -n "$SHOP" ] || unchanged "В настройках нет магазина (ROBOKASSA_MERCHANT_LOGIN)."
[ -n "$(setting PAYMENTS_NOTIFY_EMAIL)" ] || unchanged "В настройках нет почты для заказов (PAYMENTS_NOTIFY_EMAIL)."

if [ "$(setting PAYMENTS_ENABLED)" != true ] || [ "$(setting NEXT_PUBLIC_PAYMENTS_ENABLED)" != true ]; then
    # shellcheck disable=SC2016 # printed as it is
    printf '%s\n' 'Сначала включите тестовую оплату и дождитесь обновления сайта:' \
        "  sed -i -E 's/^((NEXT_PUBLIC_)?PAYMENTS_ENABLED)=.*/\\1=true/' $ENV_FILE && sudo bash infra/update-server.sh" >&2
    unchanged "Оплата на сайте выключена."
fi
[ "$(setting ROBOKASSA_TEST_MODE)" = true ] ||
    unchanged "Тестовый режим в настройках уже выключен, а скрипт нужен только для первого включения настоящих платежей."
[ "$(running_mode)" = true ] || unchanged "Сервер сайта (nest) не отвечает или работает с другими настройками."
site_answers || unchanged "Сайт $SITE_URL сейчас не отвечает на запросы об оплате. Сначала нужно починить это."

printf 'Включение НАСТОЯЩИХ платежей. Магазин Робокассы: %s\n' "$SHOP"
printf 'До последнего «да» ничего не меняется, прервать можно клавишами Ctrl+C.\n'

SNO=$(menu 'Система налогообложения компании (ответ Румянцева или Дмитрия):' \
    'osn=ОСН, общая' \
    'usn_income=УСН «доходы»' \
    'usn_income_outcome=УСН «доходы минус расходы»' \
    'off=чеки выдаёт касса компании, а не Робокасса' \
    'stop=не знаю') || unchanged "Ответа нет."
[ "$SNO" != stop ] || unchanged "Сначала узнайте систему налогообложения: она печатается в каждом чеке."
if [ "$SNO" = off ]; then
    SNO=
    TAX=off
    TAX_LABEL='чеки выдаёт касса компании'
else
    TAX=$(menu 'Ставка НДС:' 'none=без НДС' 'vat5=5%' 'vat7=7%' 'vat22=22%' 'stop=не знаю') ||
        unchanged "Ответа нет."
    [ "$TAX" != stop ] || unchanged "Сначала узнайте ставку НДС: она печатается в каждом чеке."
    TAX_LABEL="$SNO, $TAX"
fi

printf '\nПароли: кабинет Робокассы, магазин %s, «Технические настройки».\n' "$SHOP"
printf 'Нужны БОЕВЫЕ «Пароль №1» и «Пароль №2», не тестовые. При вводе их не видно.\n'
PASSWORD1=$(password 'Пароль №1') || unchanged "Ответа нет."
PASSWORD2=$(password 'Пароль №2') || unchanged "Ответа нет."

printf '\nПроверяю у Робокассы (до минуты, деньги не списываются)...\n'
HASH=$(setting ROBOKASSA_HASH)
write_candidate "$HASH"
LINKS=$(check links) || exit 1
case "$LINKS" in
    CONFIG*'must differ from'*) unchanged "Это тестовый пароль. Нужны боевые «Пароль №1» и «Пароль №2»." ;;
    CONFIG*'must be different'*) unchanged "Оба пароля одинаковые." ;;
    CONFIG*) unchanged "Сайт не принял настройки: ${LINKS#CONFIG }." ;;
    'MODE live'*) ;;
    *) unchanged "Проверка не ответила." ;;
esac

ACCEPTED=
REFUSED=
while read -r _ PAIR ALGORITHM LINK; do
    ANSWER=$(page_answer "$LINK")
    case "$ANSWER" in
        ok)
            [ "$PAIR" = straight ] || unchanged "Пароли введены в обратном порядке."
            ACCEPTED=$ALGORITHM
            break
            ;;
        29) REFUSED=true ;;
        25) unchanged "Робокасса ещё не активировала магазин (код 25). Дождитесь её одобрения." ;;
        26) unchanged "Робокасса не нашла магазин $SHOP (код 26)." ;;
        '')
            [ -z "$REFUSED" ] || unchanged "Робокасса не приняла Пароль №1 (код 29), а затем перестала отвечать. Повторите через несколько минут."
            # The page has changed or does not load. With Password 2 proven below,
            # a wrong Password 1 costs nobody money: Robokassa refuses to take it.
            ACCEPTED=unknown
            break
            ;;
        *) unchanged "Робокасса ответила отказом (код $ANSWER). Пришлите это сообщение." ;;
    esac
done < <(grep '^LINK ' <<<"$LINKS")
[ -n "$ACCEPTED" ] || unchanged "Робокасса не приняла Пароль №1 (код 29). Проверьте, что он сохранён в кабинете."
if [ "$ACCEPTED" = unknown ]; then
    printf 'Пароль №1 проверить не удалось: его проверит первая покупка.\n'
else
    if [ "$ACCEPTED" != "$HASH" ]; then
        printf 'В кабинете выбран алгоритм %s, беру его.\n' "$ACCEPTED"
        HASH=$ACCEPTED
        write_candidate "$HASH"
    fi
    printf 'Пароль №1 подходит.\n'
fi

STATE=$(check state) || exit 1
RIGHT=$(sed -n 's/^STATE //p' <<<"$STATE")
WRONG=$(sed -n 's/^CONTROL //p' <<<"$STATE")
case "$RIGHT" in
    0 | 3)
        # An answer that is the same for a wrong password proves nothing.
        if [ "$WRONG" = 1 ]; then
            YES='да, включить'
            printf 'Пароль №2 подходит.\n'
        elif [ "$ACCEPTED" = unknown ]; then
            unchanged "Не удалось проверить ни один пароль. Повторите через несколько минут."
        else
            YES='да, и я сразу проверю оплату своей покупкой'
            printf '\nПароль №2 проверить не удалось. Если в нём ошибка, клиент заплатит, а доступ не откроется.\n'
            printf 'Сразу после включения купите подписку сами и убедитесь, что доступ появился.\n'
        fi
        ;;
    1) unchanged "Робокасса не приняла Пароль №2 с алгоритмом ${HASH:-md5} (код 1). Без него сайт не узнает об оплате." ;;
    2) unchanged "Робокасса ещё не активировала магазин (код 2). Дождитесь её одобрения." ;;
    *) unchanged "Сайт не смог спросить Робокассу о платеже (${RIGHT:-нет ответа}). Пришлите это сообщение." ;;
esac

printf '\nМагазин: %s. Чеки: %s. Автопродление: выключено.\n' "$SHOP" "$TAX_LABEL"
printf 'После этого с клиентов будут списываться настоящие деньги.\n'
# A number, not a word: over ssh from Windows, Backspace takes one byte of a
# Russian letter, and the word stays wrong while it looks right on the screen.
ANSWER=$(menu 'Включить?' "yes=$YES" 'no=нет, ничего не менять') || unchanged "Ответа нет."
[ "$ANSWER" = yes ] || unchanged "Отменено."

# From here the script ends in one of two states, live or as before, whatever
# happens to the terminal: signals are ignored, Compose runs in a session of its
# own, and nothing depends on a message having been printed.
trap '' HUP INT TERM PIPE
trap - ERR
set +eE

STAMP=$(date +%Y%m%d%H%M%S)
COPY=$ENV_FILE.bak-before-live-$STAMP
NEW=$ENV_FILE.bak-new
say() { printf "$@" 2>/dev/null; }

# The file is replaced in one step: a full disk leaves the old one whole.
replace_settings() {
    cp -p "$ENV_FILE" "$NEW" && cat "$1" >"$NEW" && cmp -s "$1" "$NEW" && mv -f "$NEW" "$ENV_FILE" && return
    rm -f "$NEW"
    return 1
}
restart_api() {
    setsid -w docker compose --env-file "$ENV_FILE" -f docker-compose.yml \
        up -d --no-build --no-deps nest </dev/null >"$WORK/log" 2>&1
}
# Asked inside the container: the public address has troubles of its own.
api_answers() {
    compose "$ENV_FILE" exec -T nest wget -qO- http://127.0.0.1:3001/api/payments/products </dev/null >/dev/null 2>&1
}
wait_for_api() {
    for _ in $(seq 1 24); do
        [ "$(running_mode)" = "$1" ] && api_answers && return
        sleep "$PAUSE"
    done
    return 1
}

if ! { cp -p "$ENV_FILE" "$COPY" && cmp -s "$ENV_FILE" "$COPY" && replace_settings "$CANDIDATE"; }; then
    rm -f "$COPY"
    say '\nНе удалось записать настройки: возможно, на диске нет места. Ничего не изменено.\n'
    exit 1
fi

say '\nНастройки сохранены, перезапускаю сайт (до двух минут). Не закрывайте окно...\n'
if restart_api && wait_for_api false; then
    if site_answers; then
        say '\nГОТОВО: сайт принимает настоящие платежи.\n'
        say 'Теперь купите подписку за 500 ₽ своей картой и проверьте доступ, письмо и чек.\n'
        exit 0
    fi
    say '\nНастоящие платежи включены, но адрес %s не отвечает. Пришлите это сообщение разработчику.\n' "$SITE_URL"
    exit 1
fi

# The reason is in the log of the container that is about to be replaced.
REASON=$LOG_DIR/stilfanya-payments-live-$STAMP.log
(
    umask 077
    { cat "$WORK/log"; compose "$ENV_FILE" logs --no-color --tail=50 nest </dev/null; } >"$REASON" 2>&1
)
if replace_settings "$COPY" && restart_api && wait_for_api true; then
    say '\nСайт не запустился с новыми настройками. Прежние возвращены, настоящие платежи не включены.\n'
else
    say '\nСайт не запустился с новыми настройками, и вернуть прежние не удалось.\n'
    say 'Оплата может не работать или уже быть настоящей. Прежние настройки: %s\n' "$COPY"
fi
say 'Причина записана в %s. Пришлите разработчику это сообщение и последние строки:\n\n' "$REASON"
tail -n 8 "$REASON" 2>/dev/null
exit 1
