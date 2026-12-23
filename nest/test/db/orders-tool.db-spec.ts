import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { DataSource } from "typeorm";

/**
 * The owner's tool infra/orders.sh against the migrated PostgreSQL: the real
 * script and its real psql, with only `docker compose exec db` redirected to
 * the throwaway container. Run through `npm run test:db`.
 */
const ROOT = join(__dirname, "../../..");
const DAY_MS = 24 * 60 * 60_000;

/** Drops everything up to the service name and runs the rest in the container. */
const FAKE_DOCKER = `#!/bin/bash
set -eu
container=\${TEST_DB_CONTAINER:?run this through npm run test:db}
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

    const run = (args: string[] = [], input = "") => {
        const result = spawnSync(
            "bash",
            [join(ROOT, "infra/orders.sh"), ...args],
            {
                encoding: "utf8",
                input,
                env: {
                    ...process.env,
                    ENV_FILE: ".env.server.example",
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
        } = {},
    ): Promise<{ id: string; invId: string }> => {
        const product = overrides.product ?? "subscription_month";
        const status = overrides.status ?? "paid";
        const [row] = await dataSource.query(
            `INSERT INTO "payment_order"
                 ("user_id", "user_email", "product", "amount_kopecks",
                  "status", "is_test", "paid_at")
             VALUES ($1, 'owner-tool@example.test', $2, $3, $4, $5, $6)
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

    it.each([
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
