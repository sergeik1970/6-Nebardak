# StyleFinder: безопасное развёртывание

Этот документ описывает production-контур из четырёх сервисов:

```text
Internet -> Caddy (:80/:443) -> Next (:3000, edge)
                              -> Nest (/api/*, :3001, api_internal)
                                      -> PostgreSQL (:5432, database_internal)
```

Порты `3000`, `3001` и `5432` наружу не публикуются. Сайт не зависит от
готовности API: при недоступном Nest страницы Next продолжают открываться, а
только запросы `/api/*` возвращают ошибку upstream.

Сети разделены по назначению: Next не видит БД, Caddy не видит БД, PostgreSQL
не подключён к edge-сети. Только Nest одновременно входит в API- и
database-сегменты.

`docker-compose.yml` является основным production-файлом.
`docker-compose.prod.yml` сохраняется как его явный эквивалент.
`docker-compose.dev.yml` поднимает только локальную PostgreSQL на
`127.0.0.1:5432`.

## 1. Что хранится вне Git и Docker image

Скопируйте единый server-шаблон и ограничьте доступ:

```bash
cp .env.server.example .env.server
chmod 600 .env.server
```

`.env.server` не входит в Git и не копируется в Docker image. Сгенерируйте три
разных пароля БД длиной не менее 16 символов. DB-пароли в шаблоне
намеренно пустые: Compose остановится до создания volume, пока вы их не заполните.
Production preflight также отклоняет старые placeholder-значения, одинаковые
пароли ролей и пароль, совпадающий с именем роли:

```env
SITE_ADDRESS="stilfanya.ru, www.stilfanya.ru, stylefinder.online, www.stylefinder.online"
POSTGRES_DB=stylefinder
POSTGRES_ADMIN_USER=stylefinder_admin
POSTGRES_ADMIN_PASSWORD=REPLACE_WITH_LONG_RANDOM_ADMIN_PASSWORD
APP_DB_USER=stylefinder_app
APP_DB_PASSWORD=REPLACE_WITH_DIFFERENT_APP_PASSWORD
MIGRATOR_DB_USER=stylefinder_migrator
MIGRATOR_DB_PASSWORD=REPLACE_WITH_DIFFERENT_MIGRATOR_PASSWORD
PUBLIC_ORIGIN=https://stilfanya.ru
AUTH_ENABLED=false
AUTH_REGISTRATION_ENABLED=false
```

Аккаунты используют серверные сессии: браузер получает случайный токен только в
cookie `__Host-sf_session` (`HttpOnly; Secure; SameSite=Lax`), а в таблице
`user_session` хранится лишь его SHA-256. Подписывающего секрета нет. При
`AUTH_ENABLED=true` обязателен `PUBLIC_ORIGIN` — точный https-origin сайта; API
отклоняет изменяющие запросы с другим `Origin` или без заголовка
`X-Requested-With: stylefinder`.

Письма подтверждения почты и сброса пароля уходят через SMTP-релей. При
`AUTH_ENABLED=true` обязательны `SMTP_HOST` и `SMTP_FROM` (например,
`StilFanya <contact@stylefinder.online>`); `SMTP_USER`/`SMTP_PASSWORD`
задаются парой. На порту 465 используется TLS сразу (`SMTP_SECURE=true`), на
587 production требует STARTTLS. До включения аккаунтов у домена отправителя
должны быть SPF, DKIM и DMARC, выданные провайдером (Yandex Cloud Postbox,
Unisender Go и т. п.), иначе письма попадут в спам. Зарубежный сервис получает
адреса пользователей — это трансграничная передача по 152-ФЗ со своим
уведомлением, поэтому предпочтителен российский. В логах фиксируются только
`userId` и коды событий — без адресов и ссылок.

У Nest нет выхода в интернет (сети `internal`), поэтому SMTP идёт через
сервис `smtp-relay`: он пробрасывает TCP только на `SMTP_RELAY_UPSTREAM`, а TLS
устанавливается между Nest и провайдером напрямую. Для reg.ru:
`SMTP_RELAY_UPSTREAM=mail.hosting.reg.ru:465`, `SMTP_HOST=smtp-relay`,
`SMTP_PORT=2465`, `SMTP_SECURE=true`,
`SMTP_TLS_SERVERNAME=mail.hosting.reg.ru`. Пустой `SMTP_RELAY_UPSTREAM`
оставляет релей в режиме ожидания.

Полный порядок запуска по шагам — в [`docs/launch-checklist.md`](docs/launch-checklist.md).

Перед включением регистрации (152-ФЗ):

- заполнить реквизиты оператора в `next/src/shared/legal/operator.ts`; пока там
  есть значения в квадратных скобках, `/privacy` и `/consent` показывают плашку
  «Черновик»;
- согласовать тексты `/privacy` и `/consent` с юристом; при любом изменении
  текста согласия поднять `CURRENT_CONSENT_VERSION` одновременно в
  `nest/src/legal/consent.ts` и `next/src/shared/legal/consent.ts` (тест сверяет их);
- подать уведомление об обработке персональных данных в Роскомнадзор;
- разместить сервер, базу и резервные копии в РФ.

### Администратор

Роль `admin` не выдаётся из интерфейса. Её назначает one-off сервис `migrate`
(у него права владельца таблиц). Если аккаунта ещё нет (регистрация
выключена), создайте его сразу администратором — пароль спрашивается без
эха, в историю терминала он не попадает (без `-T`, нужен терминал):

```bash
docker compose --env-file .env.server -f docker-compose.yml --profile tools run --rm migrate \
    npm run admin:create:prod -- --email you@example.com --name "Имя"
```

Существующему аккаунту роль выдаёт:

```bash
docker compose --env-file .env.server -f docker-compose.yml --profile tools run --rm -T migrate \
    npm run admin:grant:prod -- --email you@example.com </dev/null
```

Скрипты печатают только `ADMIN_ACCOUNT_CREATED userId=…` /
`ADMIN_ROLE_GRANTED userId=…`; второй завершает все сессии аккаунта. Вход администратора идёт в два шага: пароль, затем шестизначный код
из письма (живёт 10 минут, 5 попыток, новый вход отменяет прежний код). Без
кода сессия не создаётся; если письмо не ушло, вход отвечает 503. Сессия
администратора короче обычной: 7 дней без активности и не дольше 30 дней.
Ссылка сброса пароля администратора меняет пароль, но не открывает сессию —
после неё нужен обычный вход с кодом. Закрытые API (`/api/admin/*`) принимают
только сессию, прошедшую код.

Раз в 6 часов API удаляет истёкшие сессии, использованные ссылки и коды входа,
неподтверждённые аккаунты (кроме admin), у которых 30 дней не было активности.
Это касается только аккаунтов, зарегистрированных с согласием на обработку
данных; аккаунты, созданные до этого релиза, задача не трогает.

PostgreSQL получает только admin-переменные. One-off сервис
`db-roles` создаёт отдельного владельца миграций и runtime-роль без права менять
схему. Сервис `nest` получает только runtime-реквизиты, `migrate` — только
миграционные. Runtime-роль получает DML для таблиц `user`, `user_session`, `email_token`, `login_challenge`, `trusted_device`, `project` и `subscription`, `SELECT`, `INSERT`
и `UPDATE` (без `DELETE`: это учётные записи об оплатах) для `planner_observations`,
`payment_order` и `designer_request`, `USAGE` для `user_id_seq` и
`planner_observations_id_seq` и `USAGE`/`SELECT` для `payment_order_inv_id_seq`
(номера счетов Робокассы); доступ к migration history, созданию временных объектов
и остальным sequence отсутствует. Все роли должны иметь разные имена и пароли.

Если база уже существует, `POSTGRES_ADMIN_USER` и
`POSTGRES_ADMIN_PASSWORD` при первом переходе должны совпадать с владельцем
существующего кластера: переменные Docker не переименуют роль внутри готового
volume. До запуска `db-roles` сделайте проверенный dump. Команда переносит
владение существующими таблицами и sequence на миграционную роль, поэтому этот
переход сначала репетируется на восстановленной копии базы. Для проверки именно
server-конфига укажите `STYLEFINDER_ENV_FILE=/path/to/.env.server`; без этой
переменной verification-скрипт намеренно создаёт отдельный временный volume с
эфемерными test-only credentials. После успешной проверки пароли можно ротировать
отдельной операцией.

Публичные переменные Next также находятся в `.env.server` и передаются только
на этапе сборки:

```env
NEXT_PUBLIC_API_URL=/api
NEXT_PUBLIC_AUTH_ENABLED=false
NEXT_PUBLIC_AUTH_REGISTRATION_ENABLED=false
NEXT_PUBLIC_BETA_BADGE_ENABLED=true
NEXT_PUBLIC_YM_COUNTER_ID=113737739
```

`NEXT_PUBLIC_YM_COUNTER_ID` — счётчик Яндекс Метрики. Без переменной compose
подставляет счётчик stylefinder.online; пустое значение собирает сайт без
аналитики и без cookie-баннера. Метрика загружается только после согласия
посетителя, а её домены разрешены в CSP (`infra/Caddyfile`).

`NEXT_PUBLIC_AUTH_REGISTRATION_ENABLED` действует только вместе с
`NEXT_PUBLIC_AUTH_ENABLED`. Для login-only режима включите первый auth-флаг и
оставьте registration-флаг выключенным. Серверные `AUTH_ENABLED` и
`AUTH_REGISTRATION_ENABLED` должны соответствовать опубликованному UI.

Не помещайте в переменные с префиксом `NEXT_PUBLIC_` секреты: браузер всё равно
сможет их прочитать.

### Оплата через Робокассу

Платный планировщик (подписка «Своя комната» 500 ₽ в месяц и разовая
«Доработка плана профессионалом» 3000 ₽) по умолчанию выключен: в шаблоне
`PAYMENTS_ENABLED=false` и `NEXT_PUBLIC_PAYMENTS_ENABLED=false`, все маршруты
`/api/payments/*` отвечают 404, планировщик работает как раньше. Оплата требует
аккаунтов: при `PAYMENTS_ENABLED=true` без `AUTH_ENABLED=true` API в production
не запустится. Серверный и публичный флаги включаются и выключаются вместе;
публичный читается при сборке, поэтому после его смены сайт пересобирается
(`infra/update-server.sh`).

```env
NEXT_PUBLIC_PAYMENTS_ENABLED=true
PAYMENTS_ENABLED=true
PAYMENTS_NOTIFY_EMAIL=orders@example.ru
ROBOKASSA_MERCHANT_LOGIN=REPLACE_WITH_SHOP_ID
ROBOKASSA_TEST_MODE=true
ROBOKASSA_TEST_PASSWORD1='REPLACE_WITH_TEST_PASSWORD_1'
ROBOKASSA_TEST_PASSWORD2='REPLACE_WITH_TEST_PASSWORD_2'
ROBOKASSA_PASSWORD1=''
ROBOKASSA_PASSWORD2=''
ROBOKASSA_HASH=md5
ROBOKASSA_SNO=usn_income
ROBOKASSA_TAX=none
ROBOKASSA_RECURRING_ENABLED=false
ROBOKASSA_RELAY_HOST=
ROBOKASSA_RELAY_PORT=
```

- `ROBOKASSA_MERCHANT_LOGIN` — идентификатор магазина из кабинета Робокассы.
- **Тестовые и боевые пароли.** В кабинете у магазина две пары паролей:
  боевые (Пароль №1 и №2) и тестовые (раздел тестовых параметров).
  `ROBOKASSA_TEST_MODE=true` отправляет платежи с `IsTest=1` и подписывает их
  тестовыми паролями (`ROBOKASSA_TEST_PASSWORD1/2`), `false` — боевыми
  (`ROBOKASSA_PASSWORD1/2`). При включённой оплате в production режим нужно
  указать явно, а пароли активной пары обязательны. Пароль №1 подписывает
  переход на страницу оплаты, Пароль №2 проверяет уведомление об оплате. Пароли
  хранятся только в `.env.server`, никогда в `NEXT_PUBLIC_*`, в Git или в
  переписке; API не пишет в журналы ни пароли, ни подписи. В боевом режиме
  боевой пароль не может совпадать с тестовым: API не запустится и назовёт
  переменные, но не сами пароли.
- **Пароли — в одинарных кавычках**, как в примере выше. Без кавычек Docker
  Compose заменит `$` с буквами после него и может отбросить всё после `#`, и
  подпись не сойдётся. Если в самом пароле есть одинарная кавычка, задайте в
  кабинете другой пароль.
- `ROBOKASSA_HASH` — алгоритм подписи: `md5` (по умолчанию), `sha1`, `sha256`,
  `sha384` или `sha512`. **Он должен совпадать с алгоритмом, выбранным в
  технических настройках магазина**, иначе Робокасса отклонит переход на оплату,
  а API — уведомления о ней.
- Чеки (Робочеки): `ROBOKASSA_SNO` — система налогообложения ООО (`osn`,
  `usn_income`, `usn_income_outcome`, `esn`, `patent`), `ROBOKASSA_TAX` — ставка
  НДС (`none`, `vat0`, `vat5`, `vat7`, `vat10`, `vat20`, `vat22`). Значения
  уточните у бухгалтера. В боевом режиме `ROBOKASSA_TAX` обязателен, без него
  API не запустится: с пустым значением данные чека не передаются, и из
  кабинета Робокасса ставку не подставит. Если у компании своя касса и чеки
  выдаёт она, укажите `ROBOKASSA_TAX=off`, а `ROBOKASSA_SNO` оставьте пустым.
  Пустой `ROBOKASSA_SNO` при указанной ставке допустим: систему
  налогообложения Робокасса возьмёт из кабинета.
- `PAYMENTS_NOTIFY_EMAIL` — куда приходят письма о заказах доработки плана. О
  каждом заказе их два: сразу после оплаты — номер заказа, а когда клиент
  заполнит анкету — отдельное письмо с сегментом цены и его контактами. План
  комнаты клиент присылает не сюда, а на `contact@stylefinder.online` и
  указывает номер заказа: этот ящик нужно регулярно читать. Письма идут через
  тот же SMTP, что и письма аккаунтов. Если письмо не ушло, API пробует снова каждые
  10 минут в течение 14 дней. После обновления, в котором это появилось, письма
  об уже оплаченных доработках и анкетах за последние 14 дней придут ещё раз:
  раньше отправка не отмечалась.

Если после смены настроек API не запускается, причина — в последних строках
журнала, там названа переменная:

```bash
docker compose --env-file .env.server -f docker-compose.yml logs --tail=50 nest
```

В технических настройках магазина в кабинете Робокассы укажите адреса только
на основном домене (с `www` идёт редирект, а повторный POST после редиректа
Робокасса может не выполнить):

| Поле | Адрес | Метод |
| --- | --- | --- |
| Result URL | `https://stilfanya.ru/api/payments/robokassa/result` | POST |
| Success URL | `https://stilfanya.ru/payment/success` | GET |
| Fail URL | `https://stilfanya.ru/payment/fail` | GET |

Доступ выдаётся только по Result URL — уведомлению Робокассы, подписанному
Паролем №2; страницы Success и Fail лишь показывают статус заказа. Повторное
уведомление по тому же счёту ничего не меняет. Страница оплаты открывается
переходом на `https://auth.robokassa.ru`, этот адрес разрешён в CSP
(`form-action` в `infra/Caddyfile`).

**Потерянное уведомление.** Если клиент заплатил, а уведомление не дошло, API
сам спрашивает Робокассу (OpStateExt) о боевых заказах старше 10 минут и моложе
3 дней: сначала каждые 10 минут, потом реже. У одного аккаунта проверяются
только три последних неоплаченных заказа. Заказ засчитывается, только если
Робокасса отвечает «оплачен», сумма совпадает и оплата не старше самого заказа.
От автопродления это не зависит, но `robokassa-relay` (ниже) должен работать. В журнале такой случай виден как
`payment.missed_notice_recovered`. Если он повторяется, проверьте Result URL в
кабинете. `payment.missed_notice_failed` значит, что Робокасса считает заказ
оплаченным, а засчитать его не удалось: действуйте по шагам «Клиент заплатил, а
доступа нет» в разделе «Заказы и возвраты» ниже. Исключение — причина
`date-mismatch`: в Робокассе под этим номером старая оплата другого заказа. Не
возвращайте её, а сдвиньте номера заказов (§5.4).

`payment.state_check_failed` значит, что спросить Робокассу не получилось и
клиенты с потерянным уведомлением пока ждут. Запись одна на всю проверку:
`orders` — о скольких заказах не удалось узнать, `reason` — почему:

- `ECONNREFUSED`, `ENOTFOUND`, `EAI_AGAIN`, `EHOSTUNREACH`, `ENETUNREACH`,
  `ECONNRESET`, `ETIMEDOUT` — нет связи: проверьте, что `robokassa-relay`
  работает;
- `HTTP 500` и другие номера HTTP — сбой на стороне Робокассы: если он не
  проходит, напишите в её поддержку;
- `Result.Code 1` — Робокасса не приняла подпись: проверьте боевой Пароль №2 и
  `ROBOKASSA_HASH`;
- `Result.Code 4` — под этим номером две оплаты: сверьте номера заказов (§5.4);
- `unreadable answer` и остальные номера — если повторяются, назовите их
  поддержке Робокассы.

Одна такая запись не страшна: сайт спросит ещё раз. Если они повторяются,
причину нужно устранить. Найти все эти события в журнале (он начинается с
последнего обновления сайта; пустой ответ — их не было):

```bash
docker compose --env-file .env.server -f docker-compose.yml logs --since=72h nest | grep -E 'payment\.(missed_notice|state_check)'
```

**Чеки.** Чек с оплатой Робокасса пробивает сама по данным сайта
(`ROBOKASSA_SNO`, `ROBOKASSA_TAX`). У подписки он один, на полный расчёт: доступ
открывается сразу. У доработки чеков два: с оплатой уходит чек на предоплату (НДС
в нём по расчётной ставке, для 22% это 22/122), а когда результат передан клиенту
— чек на полный расчёт. Второй чек сайт отправляет сам после команды
`infra/orders.sh done` (раздел «Заказы и возвраты» ниже), через сервис
`robokassa-receipt-relay`: он пробрасывает TCP только на `ws.roboxchange.com:443`.
По тестовым заказам чеков нет. С `ROBOKASSA_TAX=off` сайт не отправляет ни первый,
ни второй чек: оба пробивает компания.

В журнале второй чек виден так (`invId` — номер заказа):

- `payment.final_receipt_sent` — Робокасса приняла чек, `payment.final_receipt_done` —
  зарегистрировала;
- `payment.final_receipt_not_sent` — нет связи, чек не ушёл. Сайт повторяет сам
  каждые 10 минут; если не проходит, проверьте, что `robokassa-receipt-relay`
  работает;
- `payment.final_receipt_unknown` — чек ушёл, но ответа нет. Сайт сам его не
  повторяет, чтобы клиент не получил два чека, а каждые полчаса спрашивает о нём
  Робокассу;
- `payment.final_receipt_unconfirmed` — Робокасса не сказала, что с чеком. Если
  запись повторяется несколько часов, найдите заказ в кабинете;
- `payment.final_receipt_refused` — Робокасса отказала. `Attach 1000` и
  `Attach 1001` — не приняла запрос или подпись, `Attach 3` и `Fail` — не
  зарегистрировала чек, `NotProvided` — чек не предусмотрен: проверьте, что в
  кабинете включена фискализация. Если причина не ясна, назовите её поддержке
  Робокассы.

```bash
docker compose --env-file .env.server -f docker-compose.yml logs --since=72h nest | grep payment.final_receipt
```

**Автопродление.** Рекуррентные платежи Робокасса включает только по отдельной
заявке после проверки магазина. Пока одобрения нет, оставьте
`ROBOKASSA_RECURRING_ENABLED=false`: подписка продаётся как доступ на месяц, за
3 дня до окончания приходит письмо-напоминание. С `true` при оформлении
появляется обязательная галочка согласия на ежемесячное автосписание, а API раз
в час сам списывает следующий месяц через
`https://auth.robokassa.ru/Merchant/Recurring` (оплату и здесь подтверждает
Result URL). У Nest нет выхода в интернет, поэтому эти запросы идут через
сервис `robokassa-relay`: он пробрасывает TCP только на `auth.robokassa.ru:443`,
TLS устанавливается между Nest и Робокассой напрямую. Пустые
`ROBOKASSA_RELAY_HOST`/`ROBOKASSA_RELAY_PORT` означают `robokassa-relay:8443`.
Если списание не проходит 3 дня, автопродление выключается и клиент получает
письмо. «Отменить автопродление» и «Отменить подписку» в личном кабинете
оставляют доступ до конца оплаченного срока и денег не возвращают. Отметка об
отмене снимается, когда клиент сам оплатит подписку снова; запоздавшее
автосписание её не снимает. В тестовом режиме Робокасса повторные списания не
проводит, их можно проверить только боевыми платежами. Если ответ Робокассы на
списание потерялся (обрыв связи, нет уведомления на Result URL), API не списывает
повторно, пока Робокасса через OpStateExt не подтвердит, что первое списание
не прошло; такие случаи видны в журнале как `payment.recurring_state_unknown`.
Подписки, закончившиеся больше 3 дней назад, автоматически не списываются.

Порядок запуска:

1. **Аккаунты.** Включить `AUTH_ENABLED` и `NEXT_PUBLIC_AUTH_ENABLED`, настроить
   SMTP и выполнить требования 152-ФЗ (выше и в
   [`docs/launch-checklist.md`](docs/launch-checklist.md)). На сайте должны быть
   публичная оферта (`/offer`), условия возврата (`/refund`), цены (`/pricing`)
   и реквизиты ООО — без них магазин не пройдёт модерацию Робокассы. До подачи
   на модерацию заполнить в `next/src/shared/legal/payment-terms.ts` реквизиты
   продавца `LEGAL_SELLER` (полное наименование ООО, ИНН из 10 цифр, КПП, ОГРН,
   юридический и почтовый адрес) и сроки доработки `DESIGNER_SERVICE_TERMS`
   (п. 4.3 оферты) и согласовать оферту и условия возврата с директором
   продавца (сделано в декабре 2026 года; юрист тексты не проверял). Пока
   хоть одно значение в квадратных скобках, страницы показывают плашку
   «Черновик». На время модерации убрать значок «Бета»:
   `NEXT_PUBLIC_BETA_BADGE_ENABLED=false` в `.env.server` и обновить сайт —
   сайты «в разработке» Робокасса не подключает.
2. **Оплата в тестовом режиме.** Вписать идентификатор магазина и тестовые
   пароли, `ROBOKASSA_TEST_MODE=true`, `PAYMENTS_ENABLED=true`,
   `NEXT_PUBLIC_PAYMENTS_ENABLED=true`, обновить сайт. Проверить:
   `https://stilfanya.ru/api/payments/products` отдаёт список цен; тестовая
   покупка подписки открывает свою комнату в планировщике; тестовая покупка
   доработки показывает форму, а письмо приходит на `PAYMENTS_NOTIFY_EMAIL`.
   В этот период тестовой оплатой (без денег) может воспользоваться любой
   посетитель сайта. Такие подписки помечаются как тестовые (`is_test`) и
   действуют только пока `ROBOKASSA_TEST_MODE=true`: после перехода в боевой
   режим они перестают давать доступ, не продлеваются автоматически, а
   настоящая оплата начинает новый месяц с сегодняшнего дня. Анкету по
   тестовому заказу доработки сайт в боевом режиме тоже не примет. Тестовые
   заказы и подписки остаются в базе для истории; удалять их не нужно.
3. **Боевой режим.** После модерации магазина, при работающей тестовой оплате
   (шаг 2), запустить на сервере:

   ```bash
   cd /root/6-Nebardak && sudo bash infra/payments-live.sh
   ```

   Скрипт спросит систему налогообложения, ставку НДС и два боевых пароля,
   проверит их у Робокассы, не трогая работающий сайт и не списывая денег, и
   только после ответа «да» запишет настройки и перезапустит API. Прежний
   `.env.server` остаётся рядом с окончанием `.bak-before-live-…`; если API с
   новыми настройками не поднимется, скрипт сам вернёт прежние и назовёт файл с
   причиной в `/var/log`. Обрыв связи после «да» ему не мешает. Затем провести
   одну настоящую оплату. Вернуть её можно в кабинете Робокассы, а доступ после
   этого закрыть командой из раздела «Заказы и возвраты» ниже. После первых
   настоящих оплат не возвращать `ROBOKASSA_TEST_MODE=true`: уведомления о них
   подписаны боевым паролем, и сайт их не примет.
   `ROBOKASSA_RECURRING_ENABLED=true` — только после одобрения рекуррентных
   платежей.

Выключить оплату: `PAYMENTS_ENABLED=false` и
`NEXT_PUBLIC_PAYMENTS_ENABLED=false`, затем обновить сайт. Заказы и подписки
остаются в базе, планировщик снова работает без ограничений. Пока оплата
выключена, вторые чеки не уходят. Поэтому сначала закончите оплаченные доработки
и дождитесь по каждой «Готов» в строке «Второй чек» (раздел «Заказы и возвраты»).

### Заказы и возвраты

Все команды выполняются на сервере, в папке проекта:

```bash
cd /root/6-Nebardak
```

**Посмотреть заказы доработки.** Команда только показывает и ничего не меняет:

```bash
sudo bash infra/orders.sh
```

Она выводит все оплаченные заказы доработки, новые сверху: номер, дату оплаты,
почту аккаунта и ответы из анкеты — имя, телефон или Telegram, удобное время,
ценовой сегмент, комментарий. Пометка «ТЕСТОВЫЙ, денег не было» значит, что
работать по заказу не нужно. «Ещё не заполнена» — клиент заплатил, но анкету не
отправил: напишите ему на почту аккаунта. Так заказ не потеряется, даже если
письмо о нём не дошло. В списке личные данные клиентов: не пересылайте его и не
показывайте посторонним.

Анкета приходит ещё и отдельным письмом на `PAYMENTS_NOTIFY_EMAIL`. Плана комнаты
нет ни в списке, ни в этих письмах: клиент сам присылает его на
`contact@stylefinder.online` и указывает номер заказа. Регулярно читайте этот
ящик, иначе оплаченная работа не начнётся.

**Доработка готова: отправить второй чек.** Сделайте это в день, когда передали
результат клиенту. Первый чек был на предоплату, и по закону нужен ещё чек на
полный расчёт.

1. На сервере выполните команду, подставив свой номер вместо `1005`:

   ```bash
   sudo bash infra/orders.sh done 1005
   ```

2. Команда покажет заказ: дату оплаты, сумму и почту, на которую придёт чек.
   Проверьте их и введите номер заказа ещё раз. Если нажать Enter или ввести
   что-то другое, ничего не изменится.
3. Примерно через час посмотрите список заказов (`sudo bash infra/orders.sh`),
   строку «Второй чек». «Готов» — всё в порядке.

Другие значения этой строки:

- «Ждёт отправки» дольше 20 минут — нет связи с Робокассой, сайт повторяет сам.
  Если причины в скобках нет, проверьте, что оплату на сайте не выключили.
- «Робокасса его регистрирует» дольше суток — найдите заказ в кабинете Робокассы.
  Если второй чек там есть, ничего не делайте. Если нет, напишите в её поддержку:
  чек принят, но не зарегистрирован. Назовите номер заказа и причину в скобках.
  Командой такой чек повторно не отправить: Робокасса его уже приняла.
- «Робокасса отказала» — причина в скобках, расшифровка в разделе «Оплата через
  Робокассу», абзац «Чеки». Устраните её и повторите команду.
- «Подтверждения нет» — найдите заказ в кабинете Робокассы. Если второй чек там
  есть, ничего не делайте. Если его точно нет, повторите команду.
- «Сайт его не отправляет» — тестовый заказ или первый чек сайт не отправлял.

Если вы вернули деньги за доработку, команду не выполняйте: второй чек тогда не
нужен. Проверьте в кабинете Робокассы, что к возврату есть чек возврата.

**Клиент заплатил, а доступа нет.** Те же шаги, если оплаченной доработки нет в
списке заказов.

1. Найдите оплату в кабинете Робокассы и посмотрите номер заказа (номер счёта,
   `InvId`).
2. Если заказ там оплачен и ему меньше 3 дней, подождите до часа: сайт сам
   спросит Робокассу и откроет доступ. Заказ старше двух часов он проверяет
   реже, иногда раз в 6 часов. Пока ждёте, проверьте, что Result URL в кабинете
   такой, как в таблице раздела «Оплата через Робокассу», и что
   `robokassa-relay` работает:

   ```bash
   docker compose --env-file .env.server -f docker-compose.yml ps robokassa-relay
   ```

   В ответе должно быть `Up`. Если строки с `robokassa-relay` нет, запустите его:

   ```bash
   docker compose --env-file .env.server -f docker-compose.yml up -d --no-build robokassa-relay
   ```

3. Если доступ так и не открылся или заказу больше 3 дней, верните деньги в
   кабинете Робокассы и попросите клиента оплатить ещё раз.

**Закрыть подписку после возврата денег.** Возврат в Робокассе сам доступ на
сайте не закрывает.

1. Верните деньги в кабинете Робокассы. Там же посмотрите номер заказа (номер
   счёта, `InvId`).
2. На сервере выполните команду, подставив свой номер вместо `1005`:

   ```bash
   sudo bash infra/orders.sh close 1005
   ```

3. Команда покажет заказ: почту, сумму, до какого числа доступ сейчас и каким
   станет. Проверьте, что это нужный человек, и введите номер заказа ещё раз.
   Если нажать Enter или ввести что-то другое, ничего не изменится.

Команда не переводит и не возвращает деньги. Она забирает месяц, купленный этим
заказом, и выключает автопродление всей подписки. Если у клиента оплачен только
этот месяц, доступ закончится сразу; если оплачены и другие месяцы, они
останутся. Сам заказ остаётся в базе как оплаченный: это учётная запись. Второй
раз закрыть тот же заказ нельзя. Для заказа доработки команда не нужна: доступа
он не даёт.

## 2. DNS и HTTPS

Для production создайте у регистратора:

- `A`-запись корня домена на IPv4 сервера;
- `AAAA` только если сервер действительно принимает IPv6;
- при необходимости `CNAME www -> stilfanya.ru` и отдельный адрес в
  Caddyfile.

Проверьте DNS до запуска:

```bash
dig +short A stilfanya.ru
```

При `SITE_ADDRESS=stilfanya.ru` Caddy самостоятельно получает сертификат,
слушает `80/443` и перенаправляет HTTP на HTTPS. Данные ACME сохраняются в
именованном volume `caddy_data`; volume нельзя удалять при обычном обновлении.

Для временного IP-only стенда допустимо:

```env
SITE_ADDRESS=:80
```

Такой стенд доступен только по HTTP и не считается production. Не вводите на нём
пароли или персональные данные.

## 3. Первый запуск

Сначала проверьте итоговую конфигурацию без вывода секретов в терминал общего
доступа:

```bash
docker compose --env-file .env.server -f docker-compose.yml config --quiet
docker compose --env-file .env.server -f docker-compose.yml --profile tools build db caddy next nest smtp-relay robokassa-relay migrate
docker compose --env-file .env.server -f docker-compose.yml up -d db
```

Сначала создайте/обновите раздельные роли, затем выполните миграции отдельной
ролью. Эти действия не запускаются при обычном старте:

```bash
docker compose --env-file .env.server -f docker-compose.yml --profile tools run --rm db-roles
docker compose --env-file .env.server -f docker-compose.yml --profile tools run --rm migrate
docker compose --env-file .env.server -f docker-compose.yml --profile tools run --rm db-roles
docker compose --env-file .env.server -f docker-compose.yml up -d --no-build --remove-orphans
```

Повторный `db-roles` после миграций обязателен: он выдаёт runtime-роли права на
новые прикладные таблицы, но оставляет закрытой служебную таблицу TypeORM
`migrations`. Default privileges намеренно не выдают приложению доступ ко всем
будущим объектам схемы.

Для уже работающего сервера сначала остановите запись в базу или включите окно
обслуживания, сделайте dump по разделу 5 и проверьте восстановление на отдельном
volume. Только затем запускайте `db-roles` и `migrate`. Не подменяйте этот шаг
ручным `synchronize`: production-схема меняется исключительно миграциями.

Проверка:

```bash
docker compose --env-file .env.server -f docker-compose.yml ps
docker compose --env-file .env.server -f docker-compose.yml logs --tail=100 caddy next nest db
curl -fsS https://stilfanya.ru/
curl -fsS https://stilfanya.ru/api/health/live
curl -fsS https://stilfanya.ru/api/health/ready
```

Временная IP-only проверка:

```bash
curl -fsS http://SERVER_IP/
curl -fsS http://SERVER_IP/api/health/live
curl -fsS http://SERVER_IP/api/health/ready
```

Проверка закрытых портов выполняется с другой машины:

```bash
nc -vz SERVER_IP 3001
nc -vz SERVER_IP 5432
```

Оба соединения должны завершиться отказом или timeout.

## 4. Обычное обновление

Не разворачивайте непроверенную рабочую копию. Зафиксируйте SHA текущего релиза
как точку возврата и сделайте backup до миграций:

```bash
PREVIOUS_RELEASE_SHA="$(git rev-parse HEAD)"
printf 'Previous release: %s\n' "$PREVIOUS_RELEASE_SHA"
docker compose --env-file .env.server -f docker-compose.yml ps
```

После получения проверенного коммита:

```bash
git pull --ff-only
FAILED_RELEASE_SHA="$(git rev-parse HEAD)"
printf 'Candidate release: %s\n' "$FAILED_RELEASE_SHA"
docker compose --env-file .env.server -f docker-compose.yml config --quiet
docker compose --env-file .env.server -f docker-compose.yml --profile tools build db caddy next nest smtp-relay robokassa-relay migrate
docker compose --env-file .env.server -f docker-compose.yml up -d db
docker compose --env-file .env.server -f docker-compose.yml --profile tools run --rm db-roles
docker compose --env-file .env.server -f docker-compose.yml --profile tools run --rm migrate
docker compose --env-file .env.server -f docker-compose.yml --profile tools run --rm db-roles
docker compose --env-file .env.server -f docker-compose.yml up -d --no-build --remove-orphans
docker compose --env-file .env.server -f docker-compose.yml ps
```

Затем повторите HTTP-проверки и просмотрите свежие логи. В compose включена
ротация Docker JSON-логов: максимум пять файлов по 10 МБ на production-сервис.

## 5. Backup и проверка восстановления

Создайте каталог, недоступный обычным пользователям:

```bash
set -o pipefail
sudo install -d -m 700 /var/backups/stylefinder
BACKUP_FILE="/var/backups/stylefinder/stylefinder-$(date -u +%Y%m%dT%H%M%SZ).dump"
docker compose --env-file .env.server -f docker-compose.yml exec -T db sh -c \
  'pg_dump -U "$POSTGRES_USER" -d "$POSTGRES_DB" -Fc' | sudo tee "$BACKUP_FILE" >/dev/null
sudo chmod 600 "$BACKUP_FILE"
```

Проверьте, что dump читается (команда использует работающий контейнер `db`,
поэтому версия PostgreSQL совпадает с той, что сделала dump):

```bash
sudo test -s "$BACKUP_FILE"
sudo cat "$BACKUP_FILE" | docker compose --env-file .env.server -f docker-compose.yml \
  exec -T db pg_restore --list | head
```

Сам файл на том же VPS не является backup. Ежедневную внешнюю копию делает
`infra/backup/backup.sh` по systemd-таймеру:

1. `pg_dump -Fc` из контейнера `db` и проверка `pg_restore --list`;
2. шифрование [age](https://github.com/FiloSottile/age) на публичный ключ:
   приватный ключ на сервере не хранится;
3. загрузка в S3-совместимое хранилище в РФ ключом, который может только
   загружать: прочитать или удалить копии с сервера нельзя;
4. сигнал в Healthchecks.io: `/start`, затем успех или `/fail` с номером строки.

Копии лежат в `daily/`. Lifecycle-правило bucket удаляет любую копию через 30
дней — этот срок указан в политике обработки персональных данных
(`next/src/shared/legal/operator.ts`), меняйте их вместе.

### 5.1. Подготовка (один раз)

На своей машине, не на сервере, создайте ключ шифрования:

```bash
age-keygen -o stylefinder-backup.key   # строка "Public key: age1..." — публичный ключ
```

Храните `stylefinder-backup.key` в менеджере паролей и в офлайн-копии. Без него
backup не расшифровать.

В хранилище (Yandex Object Storage или Selectel S3):

- приватный bucket, например `stylefinder-backups`;
- lifecycle-правило: удалять объекты через 30 дней;
- ключ для сервера только с правом загрузки в этот bucket (в Yandex Cloud —
  сервисный аккаунт с ролью `storage.uploader` на bucket);
- отдельный ключ только на чтение для restore drill, на сервер его не класть.

В Healthchecks.io создайте три проверки:

| Проверка | Период | Grace |
| --- | --- | --- |
| `stylefinder-backup` | 1 день | 2 часа |
| `stylefinder-resources` | 10 минут | 20 минут |
| `stylefinder-restore-drill` | 31 день | 3 дня |

### 5.2. Установка на сервере

```bash
sudo apt-get install -y age curl
sudo install -d -m 700 /etc/stylefinder
sudo install -m 600 infra/backup/backup.env.example /etc/stylefinder/backup.env
sudoedit /etc/stylefinder/backup.env   # APP_DIR, AGE_RECIPIENT, S3_*, HC_*
sudo install -m 644 infra/backup/systemd/*.service infra/backup/systemd/*.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl start stylefinder-backup.service
sudo journalctl -u stylefinder-backup.service -n 20   # ожидается "uploaded stylefinder-....dump.age"
sudo systemctl enable --now stylefinder-backup.timer stylefinder-resource-check.timer
```

Unit-файлы запускают скрипты из `/srv/stylefinder`. Если checkout лежит в
другом каталоге, исправьте `ExecStart` и `APP_DIR`.

### 5.3. Проверка восстановления

Минимум раз в месяц и обязательно до включения аккаунтов восстанавливайте
свежую копию на отдельной машине с Docker (не на production-сервере):

```bash
mkdir -p ~/.config/stylefinder
cat > ~/.config/stylefinder/drill.env <<'EOF'
AGE_IDENTITY=/path/to/stylefinder-backup.key
S3_ENDPOINT=https://storage.yandexcloud.net
S3_REGION=ru-central1
S3_BUCKET=stylefinder-backups
S3_ACCESS_KEY_ID=...        # ключ только на чтение
S3_SECRET_ACCESS_KEY=...
HC_DRILL_PING_URL=https://hc-ping.com/...
EOF
chmod 600 ~/.config/stylefinder/drill.env
bash infra/backup/restore-drill.sh
```

Скрипт скачивает последнюю копию из `daily/`, расшифровывает её и
восстанавливает в одноразовый PostgreSQL-контейнер без сети. Затем проверяет
таблицу `migrations` и печатает число строк в каждой таблице. Последняя строка
`restore drill OK <дата> source=… migrations=N` — это запись о проверке:
добавьте её в журнал релизов. Непроверенный backup нельзя считать рабочим.

### 5.4. Номера заказов после восстановления рабочей базы

Заказы, сделанные после копии, в восстановленной базе пропадают, и сайт выдал бы
их номера ещё раз. Робокасса эти номера уже знает: на вопрос о новом заказе она
ответит про старую оплату. Поэтому сразу после восстановления, до запуска `nest`
и до того, как снова открыть оплату:

1. Найдите в кабинете Робокассы самый большой номер заказа (номер счёта,
   `InvId`).
2. Выполните команду, подставив его вместо `1005`. Она прибавит к нему 1000: из
   той же нумерации берут номера вторые чеки, а среди заказов их не видно.
   Пропущенные номера ничему не мешают.

   ```bash
   echo "SELECT setval('payment_order_inv_id_seq', GREATEST(1005, (SELECT last_value FROM payment_order_inv_id_seq)) + 1000);" |
     docker compose --env-file .env.server -f docker-compose.yml exec -T db sh -c \
     'psql -X -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'
   ```

3. Команда покажет число больше вашего хотя бы на 1000: следующий заказ получит
   номер на единицу больше. Назад нумерацию она не сдвигает.
4. Отметки о вторых чеках, сделанные после копии, тоже пропали. Прежде чем
   выполнить `infra/orders.sh done` для доработки, оплаченной до восстановления,
   найдите её заказ в кабинете Робокассы. Если второй чек там уже есть, команду не
   выполняйте.

## 6. Rollback

Не начинайте rollback, пока не определены `PREVIOUS_RELEASE_SHA` и SHA
неудачного релиза. Сначала остановите запись и сделайте ещё один dump: он нужен
даже при наличии pre-deploy backup.

Если старое приложение совместимо с уже применённой схемой, миграцию не
откатывайте. Верните код и обязательно пересоберите также migrator, чтобы
следующий запуск не использовал образ от другого коммита. Список сервисов в
`build` не указывается: собираются все сервисы из compose-файла того релиза,
на который возвращаетесь (в релизах до оплаты нет `robokassa-relay`):

```bash
git checkout "$PREVIOUS_RELEASE_SHA"
docker compose --env-file .env.server -f docker-compose.yml --profile tools build
docker compose --env-file .env.server -f docker-compose.yml up -d --no-build --remove-orphans
```

Если старое приложение несовместимо с новой схемой, а `down`-операция миграции
явно обратима и уже проверена на копии базы, откатите миграцию **до** `git
checkout`. В этот момент локальный `migrate` image ещё обязан соответствовать
неудачному релизу, который эту миграцию применил:

```bash
test "$(git rev-parse HEAD)" = "$FAILED_RELEASE_SHA"
docker compose --env-file .env.server -f docker-compose.yml --profile tools run --rm --no-deps migrate npm run typeorm:revert-migration:prod
git checkout "$PREVIOUS_RELEASE_SHA"
docker compose --env-file .env.server -f docker-compose.yml --profile tools build
docker compose --env-file .env.server -f docker-compose.yml up -d --no-build --remove-orphans
```

После возврата повторите readiness, HTTP-smoke и проверку закрытых портов. Если
миграция необратима или image неудачного релиза уже потерян, не пытайтесь
запускать `migration:revert` из старого checkout: восстановите проверенный
pre-deploy dump по отдельному runbook релиза и, пока оплата закрыта, сдвиньте
номера заказов (§5.4). Не удаляйте volumes командами `down -v` или `volume rm` во
время rollback.

## 7. SSH и firewall

Ранее переданный общий root-пароль необходимо сменить. Для каждого человека
используйте собственный SSH-ключ и отдельную учётную запись; это позволяет
отозвать один доступ, не меняя остальные.

На сервере создайте deploy-пользователя:

```bash
sudo adduser deploy
sudo usermod -aG sudo deploy
sudo install -d -m 700 -o deploy -g deploy /home/deploy/.ssh
sudo install -m 600 -o deploy -g deploy /dev/null /home/deploy/.ssh/authorized_keys
```

Добавьте публичный ключ в `authorized_keys`. Не добавляйте пользователя в группу
`docker` без необходимости: членство в ней практически эквивалентно root.
Используйте `sudo docker compose ...`.

Проверьте вход по ключу в отдельном терминале. Только после успешной проверки
создайте `/etc/ssh/sshd_config.d/99-stylefinder-hardening.conf`:

```text
PermitRootLogin no
PasswordAuthentication no
KbdInteractiveAuthentication no
PubkeyAuthentication yes
MaxAuthTries 3
```

Перед применением:

```bash
sudo sshd -t
sudo systemctl reload ssh
```

Не закрывайте действующую root-сессию, пока новый вход не проверен.

Firewall:

```bash
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow OpenSSH
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
sudo ufw allow 443/udp
sudo ufw enable
sudo ufw status verbose
```

Установите fail2ban, включите unattended security updates и регулярно проверяйте
необходимость перезагрузки:

```bash
sudo apt update
sudo apt install fail2ban unattended-upgrades
sudo systemctl enable --now fail2ban unattended-upgrades
test -f /var/run/reboot-required && cat /var/run/reboot-required
```

## 8. Наблюдаемость и текущие ограничения

Перед любым публичным релизом отдельно выполните обязательный реестр прав:

```bash
cd next
npm run assets:rights:release
```

Команда сверяет все файлы `public/images` с
`image-rights.manifest.json`, проверяет количество и общий SHA-256 каждого
набора и завершится ошибкой, пока у любого набора остаётся
`rightsStatus: "unverified"` или отсутствует стабильная `https://`-ссылка на
письменное подтверждение (либо внутренний идентификатор вида `record:...`).
Обычный CI запускает `assets:rights:inventory`: он защищает реестр от тихого
добавления или замены файлов, но не выдаёт разрешение на публикацию.

Минимальные проверки production:

- UptimeRobot, HTTP(S)-мониторы с интервалом 5 минут на
  `https://stilfanya.ru/`, `/api/health/live` и `/api/health/ready`
  (для ready — keyword `"ok"`); у монитора `/` включить SSL-оповещение об
  истечении сертификата;
- диск (`/`, `/var/lib/docker` от 80 %) и доступная память (меньше 10 %):
  `infra/backup/resource-check.sh` каждые 10 минут, проверка
  `stylefinder-resources` в Healthchecks.io (§5.1);
- свежесть off-site backup: проверка `stylefinder-backup` поднимает тревогу,
  если за сутки не было успешной загрузки;
- ежемесячный restore drill: проверка `stylefinder-restore-drill`;
- сбор ошибок браузера и API без паролей и токенов.

Те же проверки и состояние контейнеров выполняет Telegram-бот на отдельном
сервере: `infra/monitor-bot/README.md`.

Оповещения UptimeRobot и Healthchecks.io направьте на почту или в Telegram
владельца. Эти сервисы получают только адреса проверок и тексты сигналов, без
персональных данных пользователей.

`/api/health/live` подтверждает, что процесс отвечает. `/api/health/ready`
дополнительно выполняет безопасный `SELECT 1` и подтверждает доступность
PostgreSQL. Docker healthcheck использует readiness, а внешний uptime-monitor
должен проверять оба маршрута отдельно.

Контейнеры Next, Nest и миграций запускаются от пользователя `node`, без Linux
capabilities и с `no-new-privileges`. Тонкий образ Caddy наследует закреплённый
`caddy:2.11.7-alpine` по digest, но заменяет бинарник на тот же релиз Caddy,
пересобранный через `xcaddy` на Go 1.26.10 с `golang.org/x/net` v0.60.0: в
upstream-образе остаются CVE-2026-78667, CVE-2026-78669 и CVE-2026-97031.
Когда выйдет официальный образ с исправлениями, стадию `builder` нужно убрать.
Образ создаёт непривилегированного пользователя
`10001:10001` и заранее передаёт ему `/data` и `/config`. Поэтому новые именованные
volumes получают корректного владельца при первом подключении, а ACME-данные и
конфигурация остаются записываемыми без root. Compose удаляет все capabilities и
возвращает Caddy только `NET_BIND_SERVICE`, необходимую для контейнерных портов
`80/443`; host ports и автоматический HTTPS при доменном `SITE_ADDRESS` не
меняются. Runtime-образ Nest не содержит CLI-конфигурацию и файлы миграций: они
есть только в отдельном one-off target `migrator`. PostgreSQL требует
дополнительные права на инициализацию своего volume, поэтому его capabilities
нельзя сокращать без отдельного теста образа.

Текущий rate limiter хранит счётчики в памяти процесса Nest и рассчитан на
один экземпляр API. Перед горизонтальным масштабированием вынесите счётчики в
общий Redis-compatible storage, иначе каждый экземпляр будет применять лимит независимо.
Старые аккаунты с bcrypt cost ниже 12 не могут войти по паролю: такие хеши
намеренно не проверяются и не обновляются во время входа. Их владельцы входят
через «Забыли пароль?» (`/auth/forgot`) — сброс по письму задаёт новый хеш с
cost 12 и подтверждает почту. Сообщите им об этом до включения `AUTH_ENABLED`.

Перед включением аккаунтов прогоните `npm run test:e2e:accounts` в `next/`
(сквозные сценарии с настоящими API, PostgreSQL и Mailpit) и проверьте реальную
доставку писем выбранного SMTP-провайдера на нескольких почтовых сервисах.

## 9. Локальная разработка

```bash
docker compose -p stylefinder-dev -f docker-compose.dev.yml up -d
cd nest && npm run start:dev
cd next && npm run dev
```

Локальная база слушает только loopback-интерфейс. Dev-пароли из compose нельзя
использовать на сервере. `nest/.env` загружается только вне production; для
production Nest и мигратор принимают конфигурацию исключительно из окружения.
