import { join } from "node:path";
import { DataSource } from "typeorm";
import { User } from "../../src/entities/User/user.entity";
import { PaymentsScheduler } from "../../src/payments/payments.scheduler";
import { PaymentsService } from "../../src/payments/payments.service";
import { resultSignature } from "../../src/payments/robokassa";
import { RobokassaTransport } from "../../src/payments/robokassa-transport";
import { SubscriptionLookup } from "../../src/payments/subscription-lookup.service";
import { MailService } from "../../src/services/MailService/mail.service";
import { OperationalLogger } from "../../src/services/OperationalLogger/operational-logger.service";

/**
 * The payments SQL on PostgreSQL 16 with every migration applied: invoice
 * numbers, the idempotent paid notification, the subscription upsert, the
 * one-brief-per-order rule and the recurring charge job. Run through
 * `npm run test:db`.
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
    ROBOKASSA_HASH: "md5",
    ROBOKASSA_TAX: "",
    ROBOKASSA_SNO: "",
    ROBOKASSA_RECURRING_ENABLED: "true",
};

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
        await service.cancelAutoRenew(user.id);
        await expect(service.getSubscription(user.id)).resolves.toMatchObject({
            active: true,
            autoRenew: false,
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

        const transport: RobokassaTransport = {
            postForm: jest
                .fn()
                .mockResolvedValue({ status: 200, body: "ERROR" }),
        };
        const scheduler = new PaymentsScheduler(
            dataSource,
            mail as unknown as MailService,
            { event: jest.fn() } as unknown as OperationalLogger,
            service,
            transport,
        );

        let now = new Date();
        await scheduler.runOnce(now);
        // A second run within the day does not charge again.
        await scheduler.runOnce(new Date(now.getTime() + 60 * 60_000));
        expect(transport.postForm).toHaveBeenCalledTimes(1);

        for (let day = 1; day <= 2; day += 1) {
            now = new Date(now.getTime() + DAY_MS);
            await scheduler.runOnce(now);
        }
        expect(transport.postForm).toHaveBeenCalledTimes(3);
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
        const scheduler = new PaymentsScheduler(
            dataSource,
            mail as unknown as MailService,
            { event: jest.fn() } as unknown as OperationalLogger,
            service,
            { postForm: jest.fn() },
        );

        await scheduler.runOnce(new Date());
        await scheduler.runOnce(new Date(Date.now() + 60 * 60_000));

        const reminders = mail.send.mock.calls.filter(
            ([letter]) =>
                letter.subject === "Подписка «Своя комната» скоро закончится",
        );
        expect(reminders).toHaveLength(1);
        expect(reminders[0][0].to).toBe("pay@example.test");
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
});
