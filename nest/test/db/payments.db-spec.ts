import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DataSource } from "typeorm";
import { AddPaymentFollowUps1798000000000 } from "../../migrations/1798000000000-AddPaymentFollowUps";
import { User } from "../../src/entities/User/user.entity";
import { FinalReceiptsService } from "../../src/payments/final-receipts.service";
import { PaymentsScheduler } from "../../src/payments/payments.scheduler";
import { PaymentsService } from "../../src/payments/payments.service";
import { resultSignature } from "../../src/payments/robokassa";
import { SubscriptionLookup } from "../../src/payments/subscription-lookup.service";
import { MailService } from "../../src/services/MailService/mail.service";
import { OperationalLogger } from "../../src/services/OperationalLogger/operational-logger.service";

/**
 * The payments SQL on PostgreSQL 16 with every migration applied: invoice
 * numbers, the idempotent paid notification, the subscription upsert, the
 * one-brief-per-order rule, the recurring charge job, lost notifications, the
 * letters to the team and the second receipts. Run through `npm run test:db`.
 */
const PAYMENT_ENV = {
    NODE_ENV: "test",
    PUBLIC_ORIGIN: "https://stilfanya.example",
    PAYMENTS_ENABLED: "true",
    PAYMENTS_NOTIFY_EMAIL: "team@example.com",
    ROBOKASSA_MERCHANT_LOGIN: "stilfanya",
    ROBOKASSA_TEST_MODE: "true",
    ROBOKASSA_TEST_PASSWORD1: "db-password-one",
    ROBOKASSA_TEST_PASSWORD2: "db-password-two",
    ROBOKASSA_PASSWORD1: "db-live-password-one",
    ROBOKASSA_PASSWORD2: "db-live-password-two",
    ROBOKASSA_HASH: "md5",
    ROBOKASSA_TAX: "",
    ROBOKASSA_SNO: "",
    ROBOKASSA_RECURRING_ENABLED: "true",
};

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * 60_000;

function notification(invId: string, product: string, outSum: string) {
    return {
        OutSum: outSum,
        InvId: invId,
        Shp_product: product,
        IsTest: "1",
        SignatureValue: resultSignature("md5", {
            outSum,
            invId,
            password2: "db-password-two",
            shp: { Shp_product: product },
        }),
    };
}

describe("payments on PostgreSQL", () => {
    const originalEnvironment = Object.fromEntries(
        Object.keys(PAYMENT_ENV).map((key) => [key, process.env[key]]),
    );
    let dataSource: DataSource;
    let service: PaymentsService;
    let mail: { send: jest.Mock };
    let user: User;

    beforeAll(async () => {
        Object.assign(process.env, PAYMENT_ENV);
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
    });

    afterAll(async () => {
        await dataSource?.destroy();
        for (const [key, value] of Object.entries(originalEnvironment)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    });

    beforeEach(async () => {
        Object.assign(process.env, PAYMENT_ENV);
        await dataSource.query(`DELETE FROM "designer_request"`);
        await dataSource.query(`DELETE FROM "payment_order"`);
        await dataSource.query(`DELETE FROM "user"`);
        const [row] = await dataSource.query(
            `INSERT INTO "user" ("email", "name", "password")
             VALUES ('pay@example.test', 'Мария', 'x') RETURNING "id"`,
        );
        user = {
            id: row.id,
            name: "Мария",
            email: "pay@example.test",
        } as User;
        mail = { send: jest.fn().mockResolvedValue(undefined) };
        service = new PaymentsService(
            dataSource,
            mail as unknown as MailService,
            { event: jest.fn() } as unknown as OperationalLogger,
        );
    });

    const subscriptionOf = async (userId: number) =>
        (
            await dataSource.query(
                `SELECT * FROM "subscription" WHERE "user_id" = $1`,
                [userId],
            )
        )[0];

    const makeScheduler = (
        postForm: jest.Mock = jest.fn(),
        postToken: jest.Mock = jest.fn(),
    ) => {
        const logger = {
            event: jest.fn(),
        } as unknown as OperationalLogger;
        return new PaymentsScheduler(
            dataSource,
            mail as unknown as MailService,
            logger,
            service,
            new FinalReceiptsService(dataSource, logger, { postToken }),
            { postForm },
        );
    };

    const orderRow = async (invId: number | string) =>
        (
            await dataSource.query(
                `SELECT * FROM "payment_order" WHERE "inv_id" = $1`,
                [String(invId)],
            )
        )[0];

    const lettersAbout = (subject: string) =>
        mail.send.mock.calls.filter(([letter]) =>
            letter.subject.includes(subject),
        );

    /** The letters after a payment go out in the background. */
    const eventually = async (check: () => Promise<boolean>) => {
        for (let attempt = 0; attempt < 100; attempt += 1) {
            if (await check()) return;
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
        throw new Error("the expected state was not reached in 5 seconds");
    };

    it("numbers invoices from 1000 up and pays a subscription once", async () => {
        const first = await service.checkout(user, {
            product: "subscription_month",
            offerConsent: true,
            recurringConsent: true,
        });
        const second = await service.checkout(user, {
            product: "designer_service",
            offerConsent: true,
        });
        expect(first.invId).toBeGreaterThanOrEqual(1000);
        expect(second.invId).toBeGreaterThan(first.invId);

        const invId = String(first.invId);
        await expect(
            service.handleResult(
                notification(invId, "subscription_month", "500.000000"),
            ),
        ).resolves.toBe(invId);
        const paid = await subscriptionOf(user.id);
        expect(paid.auto_renew).toBe(true);
        expect(String(paid.recurring_parent_inv_id)).toBe(invId);
        const until = new Date(paid.active_until).getTime();
        expect(until).toBeGreaterThan(Date.now() + 27 * DAY_MS);

        // Robokassa repeats the notification: nothing is added twice.
        await service.handleResult(
            notification(invId, "subscription_month", "500.00"),
        );
        expect(
            new Date((await subscriptionOf(user.id)).active_until).getTime(),
        ).toBe(until);
        const [order] = await dataSource.query(
            `SELECT "status", "paid_at" FROM "payment_order" WHERE "inv_id" = $1`,
            [invId],
        );
        expect(order.status).toBe("paid");
        expect(order.paid_at).not.toBeNull();

        await expect(
            new SubscriptionLookup(dataSource).isActive(user.id),
        ).resolves.toBe(true);
        await service.cancelSubscription(user.id);
        await expect(service.getSubscription(user.id)).resolves.toMatchObject({
            active: true,
            autoRenew: false,
            cancelled: true,
        });
    });

    it("cancels a subscription until the next payment, not until a late charge", async () => {
        const pay = async () => {
            const { invId } = await service.checkout(user, {
                product: "subscription_month",
                offerConsent: true,
                recurringConsent: true,
            });
            await service.handleResult(
                notification(String(invId), "subscription_month", "500.00"),
            );
            return String(invId);
        };
        const parent = await pay();
        const until = (await subscriptionOf(user.id)).active_until;

        await service.cancelSubscription(user.id);
        const cancelled = await subscriptionOf(user.id);
        expect(cancelled.cancelled_at).not.toBeNull();
        expect(cancelled.active_until).toEqual(until);
        await service.cancelSubscription(user.id);
        expect((await subscriptionOf(user.id)).cancelled_at).toEqual(
            cancelled.cancelled_at,
        );

        // A charge sent just before the cancellation and confirmed after it.
        const [child] = await dataSource.query(
            `INSERT INTO "payment_order" ("user_id", "user_email", "product", "amount_kopecks", "is_test", "previous_inv_id")
             VALUES ($1, $2, 'subscription_month', 50000, true, $3) RETURNING "inv_id"`,
            [user.id, user.email, parent],
        );
        await service.handleResult(
            notification(String(child.inv_id), "subscription_month", "500.00"),
        );
        await expect(service.getSubscription(user.id)).resolves.toMatchObject({
            autoRenew: false,
            cancelled: true,
        });

        await pay();
        await expect(service.getSubscription(user.id)).resolves.toMatchObject({
            active: true,
            cancelled: false,
        });
    });

    it("extends from the current end, not from today", async () => {
        const end = new Date(Date.now() + 10 * DAY_MS);
        // The shop runs in test mode here, so the running month is a test one.
        await dataSource.query(
            `INSERT INTO "subscription" ("user_id", "active_until", "is_test") VALUES ($1, $2, true)`,
            [user.id, end],
        );
        const { invId } = await service.checkout(user, {
            product: "subscription_month",
            offerConsent: true,
            recurringConsent: true,
        });

        await service.handleResult(
            notification(String(invId), "subscription_month", "500.00"),
        );

        const extended = new Date((await subscriptionOf(user.id)).active_until);
        expect(extended.getTime()).toBeGreaterThanOrEqual(
            end.getTime() + 28 * DAY_MS,
        );
    });

    it("accepts one refinement brief for the owner's paid order", async () => {
        const { invId } = await service.checkout(user, {
            product: "designer_service",
            offerConsent: true,
        });
        const brief = {
            invId,
            priceSegment: "middle" as const,
            contactName: "Мария",
            contact: "@maria",
        };

        // Not paid yet: there is nothing to brief.
        await expect(
            service.createDesignerRequest(user, brief),
        ).rejects.toMatchObject({ status: 404 });

        await service.handleResult(
            notification(String(invId), "designer_service", "3000.00"),
        );
        await expect(
            service.getOrder(user.id, String(invId)),
        ).resolves.toMatchObject({ status: "paid", needsDesignerForm: true });

        await service.createDesignerRequest(user, brief);
        await expect(
            service.createDesignerRequest(user, brief),
        ).rejects.toMatchObject({ status: 409 });
        await expect(
            service.getOrder(user.id, String(invId)),
        ).resolves.toMatchObject({ needsDesignerForm: false });
    });

    it("charges a renewing subscription once and gives up after three failed days", async () => {
        const parent = await service.checkout(user, {
            product: "subscription_month",
            offerConsent: true,
            recurringConsent: true,
        });
        await service.handleResult(
            notification(String(parent.invId), "subscription_month", "500.00"),
        );
        // The paid month is almost over.
        await dataSource.query(
            `UPDATE "subscription" SET "active_until" = now() + interval '2 hours'
             WHERE "user_id" = $1`,
            [user.id],
        );

        const postForm = jest
            .fn()
            .mockResolvedValue({ status: 200, body: "ERROR" });
        const scheduler = makeScheduler(postForm);

        let now = new Date();
        await scheduler.runOnce(now);
        // A second run within the day does not charge again.
        await scheduler.runOnce(new Date(now.getTime() + 60 * 60_000));
        expect(postForm).toHaveBeenCalledTimes(1);

        for (let day = 1; day <= 2; day += 1) {
            now = new Date(now.getTime() + DAY_MS);
            await scheduler.runOnce(now);
        }
        expect(postForm).toHaveBeenCalledTimes(3);
        const children = await dataSource.query(
            `SELECT "status", "previous_inv_id" FROM "payment_order"
             WHERE "previous_inv_id" IS NOT NULL`,
        );
        expect(children).toHaveLength(3);
        expect(
            children.every(
                (row: { status: string }) => row.status === "failed",
            ),
        ).toBe(true);
        expect(String(children[0].previous_inv_id)).toBe(String(parent.invId));

        await scheduler.runOnce(new Date(now.getTime() + 60 * 60_000));
        const stopped = await subscriptionOf(user.id);
        expect(stopped.auto_renew).toBe(false);
        expect(stopped.failed_charges).toBe(3);
        expect(
            mail.send.mock.calls.some(
                ([letter]) =>
                    letter.subject ===
                    "Не удалось продлить подписку «Своя комната»",
            ),
        ).toBe(true);
    });

    it("reminds once three days before a subscription that does not renew", async () => {
        await dataSource.query(
            `INSERT INTO "subscription" ("user_id", "active_until", "auto_renew")
             VALUES ($1, now() + interval '2 days', false)`,
            [user.id],
        );
        const scheduler = makeScheduler();

        await scheduler.runOnce(new Date());
        await scheduler.runOnce(new Date(Date.now() + 60 * 60_000));

        const reminders = mail.send.mock.calls.filter(
            ([letter]) =>
                letter.subject === "Подписка «Своя комната» скоро закончится",
        );
        expect(reminders).toHaveLength(1);
        expect(reminders[0][0].to).toBe("pay@example.test");
    });

    it("gives the monitor bot order numbers without the client's contacts", async () => {
        // The very SQL that infra/monitor-bot/prod/stylefinder-status runs.
        const script = readFileSync(
            join(
                __dirname,
                "../../../infra/monitor-bot/prod/stylefinder-status",
            ),
            "utf8",
        );
        const [count, orders] = script
            .split(/<<'SQL'.*\r?\n/)[1]
            .split(/\r?\nSQL\r?\n/)[0]
            .split(";")
            .map((statement) => statement.trim())
            .filter((statement) => statement.startsWith("SELECT 'order"));
        const facts = async () =>
            (await dataSource.query(orders)).map((row: object) =>
                Object.values(row).map(String),
            );

        const { invId } = await service.checkout(user, {
            product: "designer_service",
            offerConsent: true,
        });
        const subscription = await service.checkout(user, {
            product: "subscription_month",
            offerConsent: true,
            recurringConsent: true,
        });
        await service.handleResult(
            notification(
                String(subscription.invId),
                "subscription_month",
                "500.00",
            ),
        );
        await expect(facts()).resolves.toEqual([]);

        await service.handleResult(
            notification(String(invId), "designer_service", "3000.00"),
        );
        await expect(facts()).resolves.toEqual([
            ["order", String(invId), "300000", "test", "waiting"],
        ]);

        // An order without a brief stays listed however old it is.
        await dataSource.query(
            `UPDATE "payment_order" SET "paid_at" = now() - interval '9 days'`,
        );
        await expect(facts()).resolves.toEqual([
            ["order", String(invId), "300000", "test", "waiting"],
        ]);
        await service.createDesignerRequest(user, {
            invId,
            priceSegment: "economy",
            contactName: "Мария",
            contact: "+79990000000",
        });
        await expect(facts()).resolves.toEqual([
            ["order", String(invId), "300000", "test", "filled"],
        ]);
        await dataSource.query(
            `UPDATE "designer_request" SET "created_at" = now() - interval '8 days'`,
        );
        await expect(facts()).resolves.toEqual([]);
        const [total] = await dataSource.query(count);
        expect(Object.values(total).map(String)).toEqual(["orders", "1"]);
    });

    it("keeps invoices and briefs when the account is deleted", async () => {
        const { invId } = await service.checkout(user, {
            product: "designer_service",
            offerConsent: true,
        });
        await service.handleResult(
            notification(String(invId), "designer_service", "3000.00"),
        );
        await service.createDesignerRequest(user, {
            invId,
            priceSegment: "premium",
            contactName: "Мария",
            contact: "+7 900 000-00-00",
        });
        await dataSource.query(`DELETE FROM "user" WHERE "id" = $1`, [user.id]);

        const [order] = await dataSource.query(
            `SELECT "user_id", "user_email" FROM "payment_order" WHERE "inv_id" = $1`,
            [String(invId)],
        );
        expect(order).toEqual({
            user_id: null,
            user_email: "pay@example.test",
        });
        const [brief] = await dataSource.query(
            `SELECT "user_id" FROM "designer_request"`,
        );
        expect(brief.user_id).toBeNull();
    });

    describe("a live payment whose notification was lost", () => {
        const opState = (state: string, stateDate = new Date()) => ({
            status: 200,
            body: `<OperationStateResponse><Result><Code>0</Code></Result>
<State><Code>${state}</Code><StateDate>${stateDate.toISOString()}</StateDate></State>
<Info><IncCurrLabel>BankCardPSR</IncCurrLabel><IncSum>500.00</IncSum><OutSum>500.00</OutSum></Info>
</OperationStateResponse>`,
        });
        const insertOrder = async (
            ageMinutes: number,
            overrides: {
                status?: string;
                isTest?: boolean;
                previous?: number | null;
                userId?: number | null;
            } = {},
        ): Promise<string> => {
            const [row] = await dataSource.query(
                `INSERT INTO "payment_order"
                     ("user_id", "user_email", "product", "amount_kopecks",
                      "status", "is_test", "previous_inv_id", "created_at")
                 VALUES ($1, $2, 'subscription_month', 50000, $3, $4, $5,
                         now() - $6 * interval '1 minute')
                 RETURNING "inv_id"`,
                [
                    overrides.userId === undefined ? user.id : overrides.userId,
                    user.email,
                    overrides.status ?? "pending",
                    overrides.isTest ?? false,
                    overrides.previous ?? null,
                    ageMinutes,
                ],
            );
            return String(row.inv_id);
        };
        const askedAbout = (postForm: jest.Mock) =>
            postForm.mock.calls
                .map(([, body]) => new URLSearchParams(body).get("InvoiceID"))
                .sort();

        beforeEach(() => {
            process.env.ROBOKASSA_TEST_MODE = "false";
            process.env.ROBOKASSA_RECURRING_ENABLED = "false";
        });

        it("is settled once, and a late notification adds nothing", async () => {
            const invId = await insertOrder(15);
            const postForm = jest.fn().mockResolvedValue(opState("100"));

            await makeScheduler(postForm).recoverOnce();

            expect(await orderRow(invId)).toMatchObject({
                status: "paid",
                payment_method: "BankCardPSR",
            });
            const paid = await subscriptionOf(user.id);
            expect(paid.is_test).toBe(false);

            await service.handleResult({
                OutSum: "500.00",
                InvId: invId,
                Shp_product: "subscription_month",
                SignatureValue: resultSignature("md5", {
                    outSum: "500.00",
                    invId,
                    password2: "db-live-password-two",
                    shp: { Shp_product: "subscription_month" },
                }),
            });
            await makeScheduler(postForm).recoverOnce(
                new Date(Date.now() + 60 * MINUTE_MS),
            );
            expect(postForm).toHaveBeenCalledTimes(1);
            expect((await subscriptionOf(user.id)).active_until).toEqual(
                paid.active_until,
            );
        });

        it("is not settled by an older payment under the same number", async () => {
            const invId = await insertOrder(15);
            const lastMonth = new Date(Date.now() - 30 * DAY_MS);
            const postForm = jest
                .fn()
                .mockResolvedValue(opState("100", lastMonth));

            await makeScheduler(postForm).recoverOnce();

            expect(postForm).toHaveBeenCalledTimes(1);
            expect((await orderRow(invId)).status).toBe("pending");
            expect(await subscriptionOf(user.id)).toBeUndefined();
        });

        it("asks only about live first payments of the last three days", async () => {
            const fresh = await insertOrder(11);
            const old = await insertOrder(3 * 24 * 60 - 5);
            await insertOrder(9);
            await insertOrder(3 * 24 * 60 + 5);
            await insertOrder(15, { isTest: true });
            await insertOrder(15, { status: "failed" });
            await insertOrder(15, { status: "paid" });
            await insertOrder(15, { previous: 900 });
            const postForm = jest.fn().mockResolvedValue(opState("5"));

            await makeScheduler(postForm).recoverOnce();

            expect(askedAbout(postForm)).toEqual([fresh, old].sort());
            expect((await orderRow(fresh)).status).toBe("pending");
        });

        it("asks less often as an order ages and never twice at once", async () => {
            const young = await insertOrder(12);
            const old = await insertOrder(2 * 24 * 60);
            const postForm = jest.fn().mockResolvedValue(opState("5"));
            const now = Date.now();

            await Promise.all([
                makeScheduler(postForm).recoverOnce(new Date(now)),
                makeScheduler(postForm).recoverOnce(new Date(now)),
            ]);
            expect(askedAbout(postForm)).toEqual([young, old].sort());

            // Ten minutes later the young order has almost doubled its age.
            postForm.mockClear();
            await makeScheduler(postForm).recoverOnce(
                new Date(now + 10 * MINUTE_MS),
            );
            expect(askedAbout(postForm)).toEqual([young]);

            postForm.mockClear();
            await makeScheduler(postForm).recoverOnce(
                new Date(now + 361 * MINUTE_MS),
            );
            expect(askedAbout(postForm)).toEqual([young, old].sort());
        });

        it("asks about at most twenty orders in one run", async () => {
            // Their accounts are deleted, so no account limit applies.
            for (let order = 0; order < 23; order += 1) {
                await insertOrder(15, { userId: null });
            }
            const postForm = jest.fn().mockResolvedValue(opState("5"));
            const now = Date.now();

            await makeScheduler(postForm).recoverOnce(new Date(now));
            expect(postForm).toHaveBeenCalledTimes(20);
            await makeScheduler(postForm).recoverOnce(new Date(now + 1000));
            expect(postForm).toHaveBeenCalledTimes(23);
        });

        it("asks about the three newest orders of one account only", async () => {
            const [other] = await dataSource.query(
                `INSERT INTO "user" ("email", "name", "password")
                 VALUES ('other@example.test', 'Пётр', 'x') RETURNING "id"`,
            );
            // Older than all the rest: the queue starts with the oldest.
            for (let order = 0; order < 20; order += 1) {
                await insertOrder(60 + order);
            }
            const newest = [
                await insertOrder(50),
                await insertOrder(40),
                await insertOrder(30),
            ];
            // Too young to ask about and paid: neither takes a place.
            await insertOrder(5);
            await insertOrder(20, { status: "paid" });
            const others = [
                await insertOrder(15, { userId: other.id }),
                await insertOrder(15, { userId: null }),
                await insertOrder(15, { userId: null }),
                await insertOrder(15, { userId: null }),
                await insertOrder(15, { userId: null }),
            ];
            const postForm = jest.fn().mockResolvedValue(opState("5"));
            const now = Date.now();

            await makeScheduler(postForm).recoverOnce(new Date(now));
            expect(askedAbout(postForm)).toEqual([...newest, ...others].sort());

            // Once asked, they do not make room for the account's older ones.
            postForm.mockClear();
            await makeScheduler(postForm).recoverOnce(new Date(now + 1000));
            expect(postForm).not.toHaveBeenCalled();
        });
    });

    describe("the second receipt of finished work", () => {
        const finished = async (
            overrides: { isTest?: boolean; status?: string | null } = {},
        ): Promise<string> => {
            const [row] = await dataSource.query(
                `INSERT INTO "payment_order"
                     ("user_id", "user_email", "product", "amount_kopecks",
                      "status", "is_test", "paid_at", "receipt_method",
                      "completed_at", "final_receipt_id", "final_receipt_status")
                 VALUES ($1, $2, 'designer_service', 300000, 'paid', $3, now(),
                         'full_prepayment', now(),
                         nextval('payment_order_inv_id_seq'), $4)
                 RETURNING "inv_id"`,
                [
                    user.id,
                    user.email,
                    overrides.isTest ?? false,
                    overrides.status === undefined
                        ? "waiting"
                        : overrides.status,
                ],
            );
            return String(row.inv_id);
        };
        const answer = (body: object) => ({
            status: 200,
            body: JSON.stringify(body),
        });
        const requests = (postToken: jest.Mock) =>
            postToken.mock.calls.map(([path, token]) => ({
                path: path.split("/").pop(),
                ...JSON.parse(
                    Buffer.from(token.split(".")[0], "base64").toString(),
                ),
            }));

        beforeEach(() => {
            process.env.ROBOKASSA_TEST_MODE = "false";
            process.env.ROBOKASSA_RECURRING_ENABLED = "false";
            process.env.ROBOKASSA_TAX = "vat22";
            process.env.ROBOKASSA_SNO = "osn";
        });

        it("is due after a prepayment receipt only", async () => {
            for (const [product, method] of [
                ["designer_service", "full_prepayment"],
                ["subscription_month", "full_payment"],
            ] as const) {
                const { invId } = await service.checkout(user, {
                    product,
                    offerConsent: true,
                });
                expect((await orderRow(invId)).receipt_method).toBe(method);
            }
        });

        it("is sent once, even by two runs at a time, and then confirmed", async () => {
            const orders = [await finished(), await finished()];
            const postToken = jest
                .fn()
                .mockResolvedValue(answer({ ResultCode: "0" }));
            const now = Date.now() + MINUTE_MS;

            await Promise.all([
                makeScheduler(undefined, postToken).recoverOnce(new Date(now)),
                makeScheduler(undefined, postToken).recoverOnce(new Date(now)),
            ]);

            const sent = requests(postToken);
            expect(sent.map(({ path }) => path)).toEqual(["Attach", "Attach"]);
            expect(sent.map(({ originId }) => originId).sort()).toEqual(
                [...orders].sort(),
            );
            const row = await orderRow(orders[0]);
            expect(row.final_receipt_status).toBe("sent");
            expect(sent.map(({ id }) => id)).toContain(
                String(row.final_receipt_id),
            );

            postToken.mockClear();
            postToken.mockResolvedValue(
                answer({ Code: "0", Statuses: [{ Code: "Done" }] }),
            );
            await makeScheduler(undefined, postToken).recoverOnce(
                new Date(now + 10 * MINUTE_MS),
            );
            expect(postToken).not.toHaveBeenCalled();
            for (const minutes of [31, 90]) {
                await makeScheduler(undefined, postToken).recoverOnce(
                    new Date(now + minutes * MINUTE_MS),
                );
            }
            expect(requests(postToken).map(({ path }) => path)).toEqual([
                "Status",
                "Status",
            ]);
            expect(await orderRow(orders[1])).toMatchObject({
                status: "paid",
                final_receipt_status: "done",
                final_receipt_note: null,
            });
        });

        it("leaves test orders and unfinished work alone", async () => {
            await finished({ isTest: true });
            await finished({ isTest: true, status: "unknown" });
            await finished({ status: null });
            await finished({ status: "refused" });
            const postToken = jest.fn();

            await makeScheduler(undefined, postToken).recoverOnce(
                new Date(Date.now() + DAY_MS),
            );

            expect(postToken).not.toHaveBeenCalled();
        });
    });

    describe("letters to the team", () => {
        const payRefinement = async (): Promise<string> => {
            const { invId } = await service.checkout(user, {
                product: "designer_service",
                offerConsent: true,
            });
            await service.handleResult(
                notification(String(invId), "designer_service", "3000.00"),
            );
            return String(invId);
        };
        const brief = (invId: string) => ({
            invId: Number(invId),
            priceSegment: "middle" as const,
            contactName: "Мария",
            contact: "@maria",
        });
        const later = () => new Date(Date.now() + 6 * MINUTE_MS);
        const ORDER = "Новый заказ доработки";
        const BRIEF = "Анкета к заказу доработки";

        it("are marked when sent and not sent again", async () => {
            const invId = await payRefinement();
            await eventually(
                async () => (await orderRow(invId)).team_notified_at !== null,
            );
            await service.createDesignerRequest(user, brief(invId));
            const [request] = await dataSource.query(
                `SELECT "team_notified_at" FROM "designer_request"`,
            );
            expect(request.team_notified_at).not.toBeNull();

            await service.resendTeamLetters(later());

            expect(lettersAbout(ORDER)).toHaveLength(1);
            expect(lettersAbout(BRIEF)).toHaveLength(1);
        });

        it("go out later, once, when mail did not work at first", async () => {
            mail.send.mockRejectedValue(new Error("smtp down"));
            const invId = await payRefinement();
            await eventually(() =>
                Promise.resolve(mail.send.mock.calls.length >= 2),
            );
            await service.createDesignerRequest(user, brief(invId));
            expect((await orderRow(invId)).team_notified_at).toBeNull();
            // The failed attempts may still hold their locks for a moment.
            await new Promise((resolve) => setTimeout(resolve, 200));

            mail.send.mockReset().mockResolvedValue(undefined);
            // Too early: the first attempt might still be under way.
            await service.resendTeamLetters(new Date());
            expect(mail.send).not.toHaveBeenCalled();
            // Two weeks later nobody needs the letter any more.
            await service.resendTeamLetters(new Date(Date.now() + 15 * DAY_MS));
            expect(mail.send).not.toHaveBeenCalled();

            mail.send.mockImplementation(
                () => new Promise((resolve) => setTimeout(resolve, 300)),
            );
            await Promise.all([
                service.resendTeamLetters(later()),
                service.resendTeamLetters(later()),
            ]);
            await service.resendTeamLetters(later());

            expect(lettersAbout(ORDER)).toHaveLength(1);
            expect(lettersAbout(BRIEF)).toHaveLength(1);
        });

        it("are left unsent by the migration only where they are owed", async () => {
            const paid = await payRefinement();
            await service.createDesignerRequest(user, brief(paid));
            await eventually(
                async () => (await orderRow(paid)).team_notified_at !== null,
            );
            const { invId: pending } = await service.checkout(user, {
                product: "designer_service",
                offerConsent: true,
            });
            const { invId: subscription } = await service.checkout(user, {
                product: "subscription_month",
                offerConsent: true,
                recurringConsent: true,
            });
            await service.handleResult(
                notification(
                    String(subscription),
                    "subscription_month",
                    "500.00",
                ),
            );
            await eventually(() =>
                Promise.resolve(lettersAbout("оплачена").length === 1),
            );

            const queryRunner = dataSource.createQueryRunner();
            try {
                const migration = new AddPaymentFollowUps1798000000000();
                await migration.down(queryRunner);
                await migration.up(queryRunner);
            } finally {
                await queryRunner.release();
            }

            expect((await orderRow(paid)).team_notified_at).toBeNull();
            expect((await orderRow(pending)).team_notified_at).not.toBeNull();
            expect(
                (await orderRow(subscription)).team_notified_at,
            ).not.toBeNull();
            const [request] = await dataSource.query(
                `SELECT "team_notified_at" FROM "designer_request"`,
            );
            expect(request.team_notified_at).toBeNull();

            // Marked while unpaid, but the team still hears of the payment.
            mail.send.mockClear();
            await service.handleResult(
                notification(String(pending), "designer_service", "3000.00"),
            );
            await eventually(() =>
                Promise.resolve(lettersAbout(ORDER).length === 1),
            );
        });
    });

    it("reminds again when the reminder could not be sent", async () => {
        // Written by the database, so the date has microseconds.
        await dataSource.query(
            `INSERT INTO "subscription" ("user_id", "active_until", "auto_renew")
             VALUES ($1, now() + interval '2 days', false)`,
            [user.id],
        );
        const scheduler = makeScheduler();
        const subject = "Подписка «Своя комната» скоро закончится";

        mail.send.mockRejectedValueOnce(new Error("smtp down"));
        await scheduler.runOnce(new Date());
        expect((await subscriptionOf(user.id)).reminder_sent_for).toBeNull();
        await scheduler.runOnce(new Date());
        await scheduler.runOnce(new Date());

        // One failed attempt and one letter.
        expect(lettersAbout(subject)).toHaveLength(2);
        expect(
            (await subscriptionOf(user.id)).reminder_sent_for,
        ).not.toBeNull();
    });

    it("takes no brief for a test order once the shop is live", async () => {
        const { invId } = await service.checkout(user, {
            product: "designer_service",
            offerConsent: true,
        });
        await service.handleResult(
            notification(String(invId), "designer_service", "3000.00"),
        );
        process.env.ROBOKASSA_TEST_MODE = "false";

        await expect(
            service.createDesignerRequest(user, {
                invId,
                priceSegment: "middle",
                contactName: "Мария",
                contact: "@maria",
            }),
        ).rejects.toMatchObject({
            status: 409,
            message: expect.stringContaining("тестовый"),
        });
        const [{ count }] = await dataSource.query(
            `SELECT count(*)::integer AS "count" FROM "designer_request"`,
        );
        expect(count).toBe(0);
    });
});
