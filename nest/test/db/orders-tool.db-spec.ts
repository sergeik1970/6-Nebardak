import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { DataSource } from "typeorm";

/**
 * The owner's tool infra/orders.sh against the migrated PostgreSQL: the real
 * script and its real psql, with only `docker compose exec db` redirected to
 * the throwaway container and the API's answer about receipts made up. Run through `npm run test:db`.
 */
const ROOT = join(__dirname, "../../..");
const DAY_MS = 24 * 60 * 60_000;

/** Drops everything up to the service name and runs the rest in the container. */
const FAKE_DOCKER = `#!/bin/bash
set -eu
container=\${TEST_DB_CONTAINER:?run this through npm run test:db}
case " $* " in *" exec -T nest "*)
    [ "$TEST_SITE_RECEIPTS" != down ] || exit 1
    echo "$TEST_SITE_RECEIPTS"
    exit
    ;;
esac
while [ "$1" != db ]; do shift; done
shift
PATH=\${PATH#*:}
exec docker exec -i "$container" "$@"
`;

describe("infra/orders.sh", () => {
    let dataSource: DataSource;
    let bin: string;
    let userId: number;

    beforeAll(async () => {
        dataSource = await new DataSource({
            type: "postgres",
            host: process.env.TEST_DB_HOST,
            port: Number(process.env.TEST_DB_PORT),
            username: "postgres",
            password: process.env.TEST_DB_PASSWORD,
            database: "stylefinder_test",
            installExtensions: false,
            migrations: [join(__dirname, "../../migrations/*.ts")],
        }).initialize();
        await dataSource.runMigrations();
        bin = mkdtempSync(join(tmpdir(), "orders-tool-"));
        writeFileSync(join(bin, "docker"), FAKE_DOCKER, { mode: 0o755 });
    });

    afterAll(async () => {
        if (bin) rmSync(bin, { recursive: true, force: true });
        await dataSource?.destroy();
    });

    beforeEach(async () => {
        await dataSource.query(`DELETE FROM "designer_request"`);
        await dataSource.query(`DELETE FROM "payment_order"`);
        await dataSource.query(`DELETE FROM "user"`);
        const [row] = await dataSource.query(
            `INSERT INTO "user" ("email", "name", "password")
             VALUES ('owner-tool@example.test', 'Мария', 'x') RETURNING "id"`,
        );
        userId = row.id;
    });

    const run = (args: string[] = [], input = "", siteReceipts = "on") => {
        const result = spawnSync(
            "bash",
            [join(ROOT, "infra/orders.sh"), ...args],
            {
                encoding: "utf8",
                input,
                env: {
                    ...process.env,
                    ENV_FILE: ".env.server.example",
                    TEST_SITE_RECEIPTS: siteReceipts,
                    PATH: `${bin}${delimiter}${process.env.PATH}`,
                },
            },
        );
        return { code: result.status, out: result.stdout, err: result.stderr };
    };

    const insertOrder = async (
        overrides: {
            product?: string;
            status?: string;
            isTest?: boolean;
            paidDaysAgo?: number;
            receiptMethod?: string;
        } = {},
    ): Promise<{ id: string; invId: string }> => {
        const product = overrides.product ?? "subscription_month";
        const status = overrides.status ?? "paid";
        const [row] = await dataSource.query(
            `INSERT INTO "payment_order"
                 ("user_id", "user_email", "product", "amount_kopecks",
                  "status", "is_test", "paid_at", "receipt_method")
             VALUES ($1, 'owner-tool@example.test', $2, $3, $4, $5, $6, $7)
             RETURNING "id", "inv_id"`,
            [
                userId,
                product,
                product === "designer_service" ? 300000 : 50000,
                status,
                overrides.isTest ?? false,
                status === "paid"
                    ? new Date(
                          Date.now() - (overrides.paidDaysAgo ?? 0) * DAY_MS,
                      )
                    : null,
                overrides.receiptMethod ?? null,
            ],
        );
        return { id: row.id, invId: String(row.inv_id) };
    };

    const giveAccess = (days: number, isTest = false) =>
        dataSource.query(
            `INSERT INTO "subscription" ("user_id", "active_until", "auto_renew", "is_test")
             VALUES ($1, now() + $2 * interval '1 day', true, $3)`,
            [userId, days, isTest],
        );

    const subscription = async () =>
        (
            await dataSource.query(
                `SELECT * FROM "subscription" WHERE "user_id" = $1`,
                [userId],
            )
        )[0];

    const daysLeft = async () =>
        (new Date((await subscription()).active_until).getTime() - Date.now()) /
        DAY_MS;

    it("lists paid refinement orders with their briefs, newest first", async () => {
        expect(run()).toMatchObject({
            code: 0,
            out: "Оплаченных заказов доработки пока нет.\n",
        });

        const older = await insertOrder({
            product: "designer_service",
            paidDaysAgo: 3,
        });
        const newer = await insertOrder({
            product: "designer_service",
            isTest: true,
        });
        const unpaid = await insertOrder({
            product: "designer_service",
            status: "pending",
        });
        const month = await insertOrder();
        await dataSource.query(
            `INSERT INTO "designer_request"
                 ("order_id", "user_id", "price_segment", "contact_name",
                  "contact", "contact_time", "comment")
             VALUES ($1, $2, 'premium', 'Мария', '@maria', 'после 18:00', $3)`,
            [older.id, userId, "Диван\nпобольше \u001b[31m"],
        );

        const { code, out } = run();

        expect(code).toBe(0);
        expect(out.indexOf(newer.invId)).toBeGreaterThan(-1);
        expect(out.indexOf(newer.invId)).toBeLessThan(out.indexOf(older.invId));
        for (const text of [
            "ТЕСТОВЫЙ",
            "ещё не заполнена",
            "owner-tool@example.test",
            "@maria",
            "после 18:00",
            "премиум",
            "Диван / побольше",
        ]) {
            expect(out).toContain(text);
        }
        // The client's text cannot send codes to the owner's terminal.
        expect(out).not.toContain("\u001b");
        expect(out).not.toContain(unpaid.invId);
        expect(out).not.toContain(month.invId);
    });

    it("keeps the line between orders narrow next to a long comment", async () => {
        const first = await insertOrder({ product: "designer_service" });
        await insertOrder({ product: "designer_service" });
        await dataSource.query(
            `INSERT INTO "designer_request"
                 ("order_id", "user_id", "price_segment", "contact_name",
                  "contact", "comment")
             VALUES ($1, $2, 'economy', 'Мария', '@maria', $3)`,
            [first.id, userId, "Ж".repeat(2000)],
        );

        const { code, out } = run();

        expect(code).toBe(0);
        expect(out).toContain("Ж".repeat(2000));
        const lines = out.split("\n").filter((line) => /^-+\+-+$/.test(line));
        expect(lines).toHaveLength(1);
        expect(lines[0].length).toBeLessThanOrEqual(80);
    });

    it("ends a refunded month at once and switches auto-renewal off", async () => {
        const { invId } = await insertOrder();
        // No longer than any calendar month, whatever today's date is.
        await giveAccess(28);

        const { code, out } = run(["close", invId], `${invId}\n`);

        expect(out).toContain("не возвращает деньги");
        expect(out).toContain("закончится сразу");
        expect(out).toContain(`Заказ №${invId} закрыт`);
        expect(code).toBe(0);
        expect(await daysLeft()).toBeLessThanOrEqual(0.01);
        expect((await subscription()).auto_renew).toBe(false);
        const [order] = await dataSource.query(
            `SELECT "status", "access_closed_at" FROM "payment_order" WHERE "inv_id" = $1`,
            [invId],
        );
        // Still an accounting record, and a repeated notification is ignored.
        expect(order.status).toBe("paid");
        expect(order.access_closed_at).not.toBeNull();

        const again = run(["close", invId], `${invId}\n`);
        expect(again.code).toBe(1);
        expect(again.err).toContain("уже закрыт");
    });

    it("keeps the other paid months", async () => {
        const first = await insertOrder({ paidDaysAgo: 5 });
        const second = await insertOrder({ paidDaysAgo: 1 });
        await giveAccess(56);

        expect(run(["close", first.invId], `${first.invId}\n`).code).toBe(0);
        const left = await daysLeft();
        expect(left).toBeGreaterThan(24);
        expect(left).toBeLessThan(29);

        expect(run(["close", second.invId], `${second.invId}\n`).code).toBe(0);
        expect(await daysLeft()).toBeLessThanOrEqual(0.01);
    });

    it("takes nothing from a newer month when the refunded one is over", async () => {
        const old = await insertOrder({ paidDaysAgo: 40 });
        await insertOrder({ paidDaysAgo: 5 });
        await giveAccess(25);

        const { code, out } = run(["close", old.invId], `${old.invId}\n`);

        expect(code).toBe(0);
        expect(out).toContain("не изменится");
        expect(await daysLeft()).toBeGreaterThan(24);
        expect((await subscription()).auto_renew).toBe(false);
    });

    it.each(["", "\n", "да\n", "1\n"])(
        "changes nothing without the exact confirmation (%j)",
        async (input) => {
            const { invId } = await insertOrder();
            await giveAccess(30);

            const { code, err } = run(["close", invId], input);

            expect(code).toBe(1);
            expect(err).toContain("ничего не изменилось");
            expect(await daysLeft()).toBeGreaterThan(29);
            expect((await subscription()).auto_renew).toBe(true);
        },
    );

    it("refuses orders that gave no access", async () => {
        const refinement = await insertOrder({ product: "designer_service" });
        const unpaid = await insertOrder({ status: "pending" });
        const test = await insertOrder({ isTest: true });
        // The live subscription must survive closing a test order.
        await giveAccess(30);

        for (const [invId, message] of [
            [refinement.invId, "доработка плана"],
            [unpaid.invId, "не оплачен"],
            [test.invId, "доступа нет"],
            ["999", "нет"],
        ]) {
            const { code, err } = run(["close", invId], `${invId}\n`);
            expect(code).toBe(1);
            expect(err).toContain(message);
        }
        expect(await daysLeft()).toBeGreaterThan(29);
        expect((await subscription()).auto_renew).toBe(true);
    });

    describe("done", () => {
        const refinement = (overrides = {}) =>
            insertOrder({
                product: "designer_service",
                receiptMethod: "full_prepayment",
                ...overrides,
            });
        const receiptOf = async (invId: string) =>
            (
                await dataSource.query(
                    `SELECT "completed_at", "final_receipt_id",
                            "final_receipt_status", "final_receipt_note",
                            "final_receipt_checked_at"
                     FROM "payment_order" WHERE "inv_id" = $1`,
                    [invId],
                )
            )[0];
        const answered = (invId: string, status: string, minutesAgo = 10) =>
            dataSource.query(
                `UPDATE "payment_order"
                 SET "final_receipt_status" = $2, "final_receipt_note" = 'Fail',
                     "final_receipt_checked_at" = now() - $3 * interval '1 minute'
                 WHERE "inv_id" = $1`,
                [invId, status, minutesAgo],
            );

        it("queues the second receipt once", async () => {
            const { invId } = await refinement();
            expect(run().out).toContain(`infra/orders.sh done ${invId}`);

            const { code, out } = run(["done", invId], `${invId}\n`);

            expect(code).toBe(0);
            expect(out).toContain("owner-tool@example.test");
            expect(out).toContain("3000.00 ₽");
            expect(out).toContain("вернули деньги");
            expect(out).toContain("второй чек");
            const receipt = await receiptOf(invId);
            expect(receipt.final_receipt_status).toBe("waiting");
            expect(receipt.completed_at).not.toBeNull();
            expect(Number(receipt.final_receipt_id)).toBeGreaterThan(
                Number(invId),
            );
            expect(run().out).toContain("ждёт отправки");

            const again = run(["done", invId], `${invId}\n`);
            expect(again.code).toBe(1);
            expect(again.err).toContain("ждёт отправки");
            expect(await receiptOf(invId)).toEqual(receipt);
        });

        it("repeats a refused receipt under a new number", async () => {
            const { invId } = await refinement();
            run(["done", invId], `${invId}\n`);
            const first = await receiptOf(invId);
            await answered(invId, "refused");
            expect(run().out).toContain("отказала (Fail)");

            expect(run(["done", invId], `${invId}\n`).code).toBe(0);

            const second = await receiptOf(invId);
            expect(second).toMatchObject({
                completed_at: first.completed_at,
                final_receipt_status: "waiting",
                final_receipt_note: null,
                final_receipt_checked_at: null,
            });
            expect(second.final_receipt_id).not.toBe(first.final_receipt_id);
        });

        it("repeats an unanswered receipt under the same number, but not while it is being sent", async () => {
            const { invId } = await refinement();
            run(["done", invId], `${invId}\n`);
            const first = await receiptOf(invId);

            await answered(invId, "unknown", 0);
            const busy = run(["done", invId], `${invId}\n`);
            expect(busy.code).toBe(1);
            expect(busy.err).toContain("прямо сейчас");

            await answered(invId, "unknown");
            const { code, out } = run(["done", invId], `${invId}\n`);
            expect(code).toBe(0);
            expect(out).toContain("в кабинете Робокассы");
            expect(await receiptOf(invId)).toMatchObject({
                final_receipt_id: first.final_receipt_id,
                final_receipt_status: "waiting",
            });
        });

        it.each(["sent", "done"])(
            "never repeats a receipt that is %s",
            async (status) => {
                const { invId } = await refinement();
                run(["done", invId], `${invId}\n`);
                await answered(invId, status);

                expect(run(["done", invId], `${invId}\n`).code).toBe(1);
                expect((await receiptOf(invId)).final_receipt_status).toBe(
                    status,
                );
            },
        );

        it("refuses orders without a prepayment receipt", async () => {
            for (const [order, message] of [
                [await insertOrder(), "подписка"],
                [await refinement({ status: "pending" }), "не оплачен"],
                [await refinement({ isTest: true }), "тестовый"],
                [
                    await insertOrder({ product: "designer_service" }),
                    "первый чек",
                ],
            ] as const) {
                const { code, err } = run(
                    ["done", order.invId],
                    `${order.invId}\n`,
                );
                expect(code).toBe(1);
                expect(err).toContain(message);
                expect(
                    (await receiptOf(order.invId)).final_receipt_status,
                ).toBeNull();
            }
        });

        it.each([
            ["payments-off", "оплата на сайте выключена"],
            ["receipts-off", "ROBOKASSA_TAX=off"],
            ["down", "не ответил"],
        ])(
            "promises no receipt when the site is %s",
            async (siteReceipts, message) => {
                const { invId } = await refinement();

                const { code, err } = run(
                    ["done", invId],
                    `${invId}\n`,
                    siteReceipts,
                );

                expect(code).toBe(1);
                expect(err).toContain(message);
                expect(
                    (await receiptOf(invId)).final_receipt_status,
                ).toBeNull();
            },
        );

        it("changes nothing without the exact confirmation", async () => {
            const { invId } = await refinement();

            const { code, err } = run(["done", invId], "да\n");

            expect(code).toBe(1);
            expect(err).toContain("ничего не изменилось");
            expect((await receiptOf(invId)).final_receipt_status).toBeNull();
        });
    });

    it.each([
        ["done"],
        ["done", "1005'"],
        ["close"],
        ["close", "1005; DROP TABLE x"],
        ["close", "1005'"],
        ["close", "01005"],
        ["close", "1005", "extra"],
        ["open", "1005"],
    ])("refuses wrong arguments: %s %s", (...args) => {
        const { code, out } = run(args.filter(Boolean));

        expect(code).toBe(1);
        expect(out).toBe("");
    });
});
