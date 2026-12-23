import assert from "node:assert/strict";
import { test } from "node:test";
import {
    evaluateProd,
    formatOrders,
    formatRegistrations,
    parseProdStatus,
    rememberOrders,
} from "../src/prod.js";

const NOW = Date.UTC(2026, 9, 22, 12);
const prod = {
    services: ["caddy", "next", "nest", "db"],
    diskLimit: 80,
    memoryFloor: 10,
    backupMaxAgeHours: 26,
};

function output({ disk = 49, memory = 61, backupAgeHours = 9, result = "success" } = {}) {
    const stamp = Math.floor((NOW - backupAgeHours * 3600_000) / 1000);
    return [
        `disk / ${disk}`,
        "disk /var/lib/docker 49",
        `memory_available ${memory}`,
        "container caddy running healthy",
        "container next running healthy",
        "container nest running healthy",
        "container db running healthy",
        "container migrate exited none",
        `backup_last_success ${stamp} stylefinder-20261022T031500Z.dump.age`,
        `backup_last_result ${result}`,
        "",
    ].join("\n");
}

function byKey(results) {
    return Object.fromEntries(results.map((result) => [result.key, result]));
}

test("a healthy server passes every check", () => {
    const results = evaluateProd(parseProdStatus(output()), prod, NOW);
    assert.deepEqual(
        results.filter((result) => !result.ok),
        [],
    );
    assert.equal(results.length, 8);
    assert.equal(
        byKey(results)["prod:backup"].detail,
        "успешный 9 ч 0 мин назад, stylefinder-20261022T031500Z.dump.age",
    );
});

test("flags a full disk and low memory", () => {
    const results = byKey(
        evaluateProd(parseProdStatus(output({ disk: 85, memory: 6 })), prod, NOW),
    );
    assert.equal(results["prod:disk:/"].ok, false);
    assert.equal(results["prod:disk:/"].detail, "занято 85%");
    assert.equal(results["prod:memory"].ok, false);
});

test("flags a stale backup, a failed last run and a missing stamp", () => {
    const stale = byKey(evaluateProd(parseProdStatus(output({ backupAgeHours: 30 })), prod, NOW));
    assert.equal(stale["prod:backup"].ok, false);

    const failed = byKey(evaluateProd(parseProdStatus(output({ result: "exit-code" })), prod, NOW));
    assert.equal(failed["prod:backup"].ok, false);
    assert.match(failed["prod:backup"].detail, /последний запуск: exit-code/);

    const missing = byKey(evaluateProd(parseProdStatus("backup_last_result success\n"), prod, NOW));
    assert.equal(missing["prod:backup"].ok, false);
    assert.equal(missing["prod:backup"].detail, "нет отметки об успешном бэкапе");
});

test("flags unhealthy, stopped and missing containers", () => {
    const text = output()
        .replace("container nest running healthy", "container nest running unhealthy")
        .replace("container next running healthy", "container next exited none")
        .replace("container db running healthy\n", "");
    const results = byKey(evaluateProd(parseProdStatus(text), prod, NOW));
    assert.equal(results["prod:container:caddy"].ok, true);
    assert.equal(results["prod:container:nest"].detail, "running, unhealthy");
    assert.equal(results["prod:container:nest"].ok, false);
    assert.equal(results["prod:container:next"].detail, "exited");
    assert.equal(results["prod:container:next"].ok, false);
    assert.equal(results["prod:container:db"].detail, "не найден");
});

test("a finished one-off container does not hide the running one", () => {
    const text = "container db running healthy\ncontainer db exited none\n";
    assert.equal(parseProdStatus(text).containers.get("db").state, "running");
});

test("sign-ups are announced only after the first poll and only when the last id grows", () => {
    const users = parseProdStatus("users 42 57\n").users;
    assert.deepEqual(users, { count: 42, lastId: 57 });
    assert.equal(formatRegistrations(null, users), null);
    assert.equal(formatRegistrations(57, users), null);
    assert.equal(
        formatRegistrations(56, users),
        "🎉 Новая регистрация (id 57). Всего пользователей: 42.",
    );
    assert.match(formatRegistrations(54, users), /Новых регистраций: 3/);
    assert.equal(formatRegistrations(56, parseProdStatus(output()).users), null);
});

const pollOrders = (...lines) => parseProdStatus(["orders 1", ...lines, ""].join("\n")).orders;

test("a paid designer order is announced once, and once more when its brief is filled", () => {
    let known = rememberOrders(null, pollOrders());
    const paid = pollOrders("order 1003 300000 live waiting");
    assert.deepEqual(paid, [{ invId: "1003", rub: 3000, test: false, filled: false }]);
    assert.equal(
        formatOrders(known, paid),
        "💰 Новый заказ доработки №1003, 3000 ₽. Клиент ещё не заполнил анкету.",
    );
    known = rememberOrders(known, paid);
    assert.equal(formatOrders(known, paid), null);

    const filled = pollOrders("order 1003 300000 live filled");
    assert.equal(
        formatOrders(known, filled),
        "📝 Заказ доработки №1003, 3000 ₽. Анкета заполнена.\n" +
            "Контакты клиента должны прийти письмом на почту для заказов. " +
            "Если письма нет, проверьте почту на сервере.",
    );
    known = rememberOrders(known, filled);
    assert.equal(formatOrders(known, filled), null);

    assert.match(
        formatOrders(known, pollOrders("order 1004 300000 test filled")),
        /^💰 Новый заказ доработки №1004, 3000 ₽ \(тестовый\)\. Анкета заполнена\./,
    );
});

test("a late answer from a slow poll does not repeat the brief message", () => {
    const waiting = pollOrders("order 1003 300000 live waiting");
    const filled = pollOrders("order 1003 300000 live filled");
    let known = rememberOrders(rememberOrders(null, waiting), filled);
    assert.equal(formatOrders(known, waiting), null);
    known = rememberOrders(known, waiting);
    assert.equal(formatOrders(known, filled), null);
});

test("order messages stay within Telegram's limit and keep the newest orders", () => {
    const many = pollOrders(
        ...Array.from({ length: 500 }, (_, i) => `order ${1000 + i} 300000 test filled`),
    );
    for (const text of [formatOrders(null, many), formatOrders(new Map(), many)]) {
        assert.ok(text.length < 4096, `${text.length} characters`);
        assert.match(text, /…и ещё 480 более ранних/);
        assert.match(text, /№1499/);
        assert.doesNotMatch(text, /№1479,/);
    }
});

test("after a restart the bot lists the orders instead of announcing them", () => {
    const { orders } = parseProdStatus(
        "orders 2\norder 1003 300000 test filled\norder 1007 300000 live waiting\n",
    );
    assert.equal(
        formatOrders(null, orders),
        [
            "🧾 Заказы доработки за 7 дней и все без анкеты:",
            "• №1003, 3000 ₽ (тестовый): анкета заполнена",
            "• №1007, 3000 ₽: ждём анкету от клиента",
        ].join("\n"),
    );
    assert.equal(formatOrders(null, parseProdStatus("orders 0\n").orders), null);

    // The brief of a listed order is filled later: not a second sale.
    assert.match(
        formatOrders(rememberOrders(null, orders), pollOrders("order 1007 300000 live filled")),
        /^📝 Заказ доработки №1007, 3000 ₽\. Анкета заполнена\./,
    );
});

test("a poll without order data neither announces nor forgets anything", () => {
    const { orders } = parseProdStatus(output());
    assert.equal(orders, null);
    assert.equal(formatOrders(null, orders), null);
    assert.equal(rememberOrders(null, orders), null);
    const known = new Map([["1003", true]]);
    assert.equal(rememberOrders(known, orders), known);
});
