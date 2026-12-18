import {
    BadRequestException,
    ConflictException,
    NotFoundException,
} from "@nestjs/common";
import { DataSource } from "typeorm";
import { User } from "../entities/User/user.entity";
import { MailService } from "../services/MailService/mail.service";
import { OperationalLogger } from "../services/OperationalLogger/operational-logger.service";
import { PaymentsService, ResultRejectedError } from "./payments.service";
import { paymentSignature, resultSignature } from "./robokassa";

const PAYMENT_ENV = {
    NODE_ENV: "test",
    PUBLIC_ORIGIN: "https://stilfanya.example",
    PAYMENTS_ENABLED: "true",
    PAYMENTS_NOTIFY_EMAIL: "team@example.com",
    ROBOKASSA_MERCHANT_LOGIN: "stilfanya",
    ROBOKASSA_TEST_MODE: "true",
    ROBOKASSA_TEST_PASSWORD1: "test-one",
    ROBOKASSA_TEST_PASSWORD2: "test-two",
    ROBOKASSA_HASH: "",
    ROBOKASSA_TAX: "",
    ROBOKASSA_SNO: "",
    ROBOKASSA_RECURRING_ENABLED: "",
};

const user = {
    id: 7,
    name: "Мария",
    email: "maria@example.com",
} as User;

interface OrderFixture {
    id: string;
    inv_id: string;
    user_id: number | null;
    user_email: string;
    product: "subscription_month" | "designer_service";
    amount_kopecks: number;
    status: "pending" | "paid" | "failed" | "cancelled";
    is_test: boolean;
    recurring_parent: boolean;
    previous_inv_id: string | null;
    project_id: string | null;
}

const order = (overrides: Partial<OrderFixture> = {}): OrderFixture => ({
    id: "order-uuid",
    inv_id: "1000",
    user_id: 7,
    user_email: "maria@example.com",
    product: "subscription_month",
    amount_kopecks: 50000,
    status: "pending",
    is_test: true,
    recurring_parent: false,
    previous_inv_id: null,
    project_id: null,
    ...overrides,
});

type Handler = (sql: string, parameters: unknown[]) => unknown;

function makeService(handler: Handler = () => []) {
    const query = jest.fn(async (sql: string, parameters: unknown[] = []) =>
        handler(sql, parameters),
    );
    const dataSource = {
        query,
        transaction: jest.fn(async (work: (manager: unknown) => unknown) =>
            work({ query }),
        ),
    } as unknown as DataSource;
    const mail = { send: jest.fn().mockResolvedValue(undefined) };
    const logger = { event: jest.fn() };
    const service = new PaymentsService(
        dataSource,
        mail as unknown as MailService,
        logger as unknown as OperationalLogger,
    );
    return { service, query, mail, logger };
}

/** A database with one order that answers like PostgreSQL would. */
function orderDatabase(stored: OrderFixture) {
    return (sql: string): unknown => {
        if (sql.includes(`FROM "payment_order"`) && sql.includes("FOR UPDATE"))
            return sql && stored ? [stored] : [];
        if (sql.includes(`UPDATE "payment_order"`)) return [[], 1];
        if (sql.includes(`INSERT INTO "subscription"`)) {
            return [
                {
                    active_until: new Date("2027-01-10T09:00:00.000Z"),
                    auto_renew: stored.recurring_parent,
                },
            ];
        }
        if (sql.includes(`FROM "user"`))
            return [{ name: "Мария", email: "maria@example.com" }];
        return [];
    };
}

function notification(
    overrides: Record<string, string> = {},
    password2 = "test-two",
): Record<string, string> {
    const params = {
        OutSum: "500.000000",
        InvId: "1000",
        Shp_product: "subscription_month",
        IsTest: "1",
        EMail: "maria@example.com",
        Fee: "0.00",
        PaymentMethod: "BankCard",
        ...overrides,
    };
    return {
        ...params,
        SignatureValue: resultSignature("md5", {
            outSum: params.OutSum,
            invId: params.InvId,
            password2,
            shp: { Shp_product: params.Shp_product },
        }).toUpperCase(),
    };
}

const flush = async () => {
    for (let i = 0; i < 5; i += 1) {
        await new Promise((resolve) => setImmediate(resolve));
    }
};

describe("PaymentsService", () => {
    const originalEnvironment = Object.fromEntries(
        Object.keys(PAYMENT_ENV).map((key) => [key, process.env[key]]),
    );

    beforeEach(() => {
        Object.assign(process.env, PAYMENT_ENV);
    });

    afterAll(() => {
        for (const [key, value] of Object.entries(originalEnvironment)) {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    });

    describe("checkout", () => {
        it("stores a pending order and returns a signed Robokassa link", async () => {
            const { service, query, logger } = makeService(() => [
                { inv_id: "1042" },
            ]);

            const result = await service.checkout(user, {
                product: "designer_service",
                projectId: "3f0c2a52-9a43-4c2b-8f3e-2b1d7c9e4a10",
                offerConsent: true,
            });

            expect(result.invId).toBe(1042);
            const [sql, parameters] = query.mock.calls[0];
            expect(sql).toMatch(/INSERT INTO "payment_order"/);
            // Only the buyer's own project is kept on the order.
            expect(sql).toContain(
                `(SELECT p."id" FROM "project" p WHERE p."id" = $7::uuid AND p."owner_user_id" = $1)`,
            );
            expect(parameters).toEqual([
                7,
                "maria@example.com",
                "designer_service",
                300000,
                true,
                false,
                "3f0c2a52-9a43-4c2b-8f3e-2b1d7c9e4a10",
            ]);

            const url = new URL(result.url);
            expect(url.host).toBe("auth.robokassa.ru");
            expect(url.searchParams.get("OutSum")).toBe("3000.00");
            expect(url.searchParams.get("InvId")).toBe("1042");
            expect(url.searchParams.get("IsTest")).toBe("1");
            expect(url.searchParams.get("Email")).toBe("maria@example.com");
            expect(url.searchParams.get("Shp_product")).toBe(
                "designer_service",
            );
            expect(url.searchParams.has("Recurring")).toBe(false);
            expect(url.searchParams.has("Receipt")).toBe(false);
            expect(url.searchParams.get("SignatureValue")).toBe(
                paymentSignature("md5", {
                    merchantLogin: "stilfanya",
                    outSum: "3000.00",
                    invId: "1042",
                    password1: "test-one",
                    shp: { Shp_product: "designer_service" },
                }),
            );
            expect(JSON.stringify(logger.event.mock.calls)).not.toMatch(
                /test-one|test-two|maria@/,
            );
        });

        it("adds the receipt when a tax rate is configured", async () => {
            process.env.ROBOKASSA_TAX = "none";
            process.env.ROBOKASSA_SNO = "usn_income";
            const { service } = makeService(() => [{ inv_id: "1043" }]);

            const { url } = await service.checkout(user, {
                product: "subscription_month",
                offerConsent: true,
            });

            const receipt = new URL(url).searchParams.get("Receipt")!;
            expect(JSON.parse(decodeURIComponent(receipt))).toEqual({
                sno: "usn_income",
                items: [
                    {
                        name: "Своя комната",
                        quantity: 1,
                        sum: 500,
                        payment_method: "full_payment",
                        payment_object: "service",
                        tax: "none",
                    },
                ],
            });
        });

        it("asks for auto-debit consent when recurring charges are on", async () => {
            process.env.ROBOKASSA_RECURRING_ENABLED = "true";
            const { service, query } = makeService(() => [{ inv_id: "1044" }]);

            await expect(
                service.checkout(user, {
                    product: "subscription_month",
                    offerConsent: true,
                }),
            ).rejects.toBeInstanceOf(BadRequestException);
            expect(query).not.toHaveBeenCalled();

            const { url } = await service.checkout(user, {
                product: "subscription_month",
                offerConsent: true,
                recurringConsent: true,
            });
            expect(new URL(url).searchParams.get("Recurring")).toBe("true");
            expect(query.mock.calls[0][1][5]).toBe(true);
        });

        it("does not ask for auto-debit consent on a one-off service", async () => {
            process.env.ROBOKASSA_RECURRING_ENABLED = "true";
            const { service } = makeService(() => [{ inv_id: "1045" }]);

            const { url } = await service.checkout(user, {
                product: "designer_service",
                offerConsent: true,
            });

            expect(new URL(url).searchParams.has("Recurring")).toBe(false);
        });

        it("answers 404 while payments are off", async () => {
            process.env.PAYMENTS_ENABLED = "false";
            const { service } = makeService();

            await expect(
                service.checkout(user, {
                    product: "subscription_month",
                    offerConsent: true,
                }),
            ).rejects.toBeInstanceOf(NotFoundException);
        });
    });

    describe("ResultURL", () => {
        it("marks the order paid and extends the subscription by a month", async () => {
            const { service, query, mail } = makeService(
                orderDatabase(order()),
            );

            await expect(service.handleResult(notification())).resolves.toBe(
                "1000",
            );

            const update = query.mock.calls.find(([sql]) =>
                sql.includes(`UPDATE "payment_order"`),
            )!;
            expect(update[0]).toMatch(/"status" <> 'paid'/);
            expect(update[1]).toEqual(["order-uuid", "BankCard"]);
            const upsert = query.mock.calls.find(([sql]) =>
                sql.includes(`INSERT INTO "subscription"`),
            )!;
            expect(upsert[0]).toMatch(
                /GREATEST\(s\."active_until", now\(\)\) \+ interval '1 month'/,
            );
            // A one-off month: no auto-renewal, no parent invoice; a test
            // order's month is marked as a test one.
            expect(upsert[1]).toEqual([7, false, null, false, true]);

            await flush();
            expect(mail.send).toHaveBeenCalledTimes(1);
            expect(mail.send.mock.calls[0][0]).toMatchObject({
                to: "maria@example.com",
                subject: "Подписка «Своя комната» оплачена",
            });
        });

        it("turns on auto-renewal for a paid Recurring=true order", async () => {
            process.env.ROBOKASSA_RECURRING_ENABLED = "true";
            const { service, query } = makeService(
                orderDatabase(order({ recurring_parent: true })),
            );

            await service.handleResult(notification());

            const upsert = query.mock.calls.find(([sql]) =>
                sql.includes(`INSERT INTO "subscription"`),
            )!;
            expect(upsert[1]).toEqual([7, true, "1000", false, true]);
        });

        it("never lets test and live months add up", async () => {
            const { service, query } = makeService(orderDatabase(order()));

            await service.handleResult(notification());

            const upsert = query.mock.calls.find(([sql]) =>
                sql.includes(`INSERT INTO "subscription"`),
            )!;
            // A live payment over a test month starts over from today with
            // its own parent; a test one leaves a running live month alone.
            expect(upsert[0]).toContain(
                `WHEN (s."is_test" <> $5::boolean AND (s."is_test" OR s."active_until" <= now())) THEN now() + interval '1 month'`,
            );
            expect(upsert[0]).toContain(
                `WHEN (NOT s."is_test" AND $5::boolean AND s."active_until" > now()) THEN s."active_until"`,
            );
            expect(upsert[0]).toMatch(
                /"is_test" = CASE WHEN .* ELSE EXCLUDED\."is_test" END/,
            );
        });

        it("keeps the subscription's own renewal settings for a child charge", async () => {
            process.env.ROBOKASSA_RECURRING_ENABLED = "true";
            const { service, query } = makeService(
                orderDatabase(
                    order({ inv_id: "1100", previous_inv_id: "1000" }),
                ),
            );

            await service.handleResult(notification({ InvId: "1100" }));

            const upsert = query.mock.calls.find(([sql]) =>
                sql.includes(`INSERT INTO "subscription"`),
            )!;
            expect(upsert[0]).toMatch(/OR \$4::boolean THEN s\."auto_renew"/);
            expect(upsert[1]).toEqual([7, true, "1000", true, true]);
        });

        it("answers a repeated notification without granting twice", async () => {
            const { service, query, mail } = makeService(
                orderDatabase(order({ status: "paid" })),
            );

            await expect(service.handleResult(notification())).resolves.toBe(
                "1000",
            );
            await flush();

            expect(
                query.mock.calls.some(([sql]) =>
                    /UPDATE "payment_order"|INSERT INTO "subscription"/.test(
                        sql,
                    ),
                ),
            ).toBe(false);
            expect(mail.send).not.toHaveBeenCalled();
        });

        it("tells the team and the client about a paid refinement", async () => {
            const { service, query, mail } = makeService(
                orderDatabase(
                    order({
                        product: "designer_service",
                        amount_kopecks: 300000,
                    }),
                ),
            );

            await service.handleResult(
                notification({
                    OutSum: "3000.00",
                    Shp_product: "designer_service",
                }),
            );
            await flush();

            expect(
                query.mock.calls.some(([sql]) =>
                    sql.includes(`INSERT INTO "subscription"`),
                ),
            ).toBe(false);
            const letters = mail.send.mock.calls.map(([message]) => message);
            expect(letters.map((letter) => letter.to)).toEqual([
                "team@example.com",
                "maria@example.com",
            ]);
            expect(letters[0].subject).toBe(
                "[ТЕСТ] Новый заказ доработки (3000 ₽) №1000",
            );
            expect(letters[1].text).toContain(
                "https://stilfanya.example/payment/success?InvId=1000",
            );
        });

        it("rejects a wrong signature before touching the database", async () => {
            const { service, query } = makeService(orderDatabase(order()));

            await expect(
                service.handleResult(notification({}, "live-password-2")),
            ).rejects.toMatchObject({ reason: "bad-signature" });
            await expect(
                service.handleResult({
                    ...notification(),
                    Shp_product: "designer_service",
                }),
            ).rejects.toMatchObject({ reason: "bad-signature" });
            expect(query).not.toHaveBeenCalled();
        });

        it.each([
            [{ InvId: "" }],
            [{ InvId: "12a" }],
            [{ InvId: "0" }],
            [{ OutSum: "" }],
        ])("rejects a malformed notification %p", async (overrides) => {
            const { service } = makeService(orderDatabase(order()));

            await expect(
                service.handleResult(notification(overrides)),
            ).rejects.toMatchObject({ reason: "malformed" });
        });

        it("rejects a notification without a signature", async () => {
            const { service } = makeService(orderDatabase(order()));
            const params = notification();
            delete params.SignatureValue;

            await expect(service.handleResult(params)).rejects.toBeInstanceOf(
                ResultRejectedError,
            );
        });

        it("rejects an unknown invoice", async () => {
            const { service } = makeService(() => []);

            await expect(
                service.handleResult(notification()),
            ).rejects.toMatchObject({ reason: "unknown-order" });
        });

        it("rejects a signed amount that differs from the order", async () => {
            const { service, query } = makeService(orderDatabase(order()));

            await expect(
                service.handleResult(notification({ OutSum: "5.00" })),
            ).rejects.toMatchObject({ reason: "amount-mismatch" });
            expect(
                query.mock.calls.some(([sql]) =>
                    sql.includes(`UPDATE "payment_order"`),
                ),
            ).toBe(false);
        });

        it("rejects a signed product that differs from the order", async () => {
            const { service } = makeService(orderDatabase(order()));

            await expect(
                service.handleResult(
                    notification({ Shp_product: "designer_service" }),
                ),
            ).rejects.toMatchObject({ reason: "product-mismatch" });
        });

        it("never lets a test notification pay a live order", async () => {
            const { service } = makeService(
                orderDatabase(order({ is_test: false })),
            );

            await expect(
                service.handleResult(notification()),
            ).rejects.toMatchObject({ reason: "mode-mismatch" });
        });
    });

    describe("a child charge OpStateExt reports as paid", () => {
        it("is marked paid and adds the month", async () => {
            const { service, query } = makeService(
                orderDatabase(
                    order({ inv_id: "1100", previous_inv_id: "1000" }),
                ),
            );

            await service.settleConfirmedCharge("1100", "BankCardPSR");

            const update = query.mock.calls.find(([sql]) =>
                sql.includes(`UPDATE "payment_order"`),
            )!;
            expect(update[1]).toEqual(["order-uuid", "BankCardPSR"]);
            expect(
                query.mock.calls.some(([sql]) =>
                    sql.includes(`INSERT INTO "subscription"`),
                ),
            ).toBe(true);
        });

        it("never settles a first payment or an order of the other mode", async () => {
            const first = makeService(orderDatabase(order()));
            const live = makeService(
                orderDatabase(
                    order({ previous_inv_id: "1000", is_test: false }),
                ),
            );

            await expect(
                first.service.settleConfirmedCharge("1000", null),
            ).rejects.toMatchObject({ reason: "mode-mismatch" });
            await expect(
                live.service.settleConfirmedCharge("1000", null),
            ).rejects.toMatchObject({ reason: "mode-mismatch" });
        });
    });

    describe("orders and subscription", () => {
        it("shows the owner's order and whether the refinement form is due", async () => {
            const { service, query } = makeService(() => [
                {
                    inv_id: "1000",
                    product: "designer_service",
                    status: "paid",
                    amount_kopecks: 300000,
                    paid_at: new Date("2026-12-10T10:00:00.000Z"),
                    has_request: false,
                },
            ]);

            await expect(service.getOrder(7, "1000")).resolves.toEqual({
                invId: 1000,
                product: "designer_service",
                status: "paid",
                amountRub: 3000,
                paidAt: "2026-12-10T10:00:00.000Z",
                needsDesignerForm: true,
            });
            expect(query.mock.calls[0][1]).toEqual(["1000", 7]);
        });

        it.each(["abc", "0", "1".repeat(19)])(
            "answers 404 for the invoice id %p without a query",
            async (invId) => {
                const { service, query } = makeService();

                await expect(service.getOrder(7, invId)).rejects.toBeInstanceOf(
                    NotFoundException,
                );
                expect(query).not.toHaveBeenCalled();
            },
        );

        it("answers 404 for someone else's order", async () => {
            const { service } = makeService(() => []);

            await expect(service.getOrder(7, "1000")).rejects.toBeInstanceOf(
                NotFoundException,
            );
        });

        it("reports an active subscription and whether recurring is available", async () => {
            const now = new Date("2026-12-10T10:00:00.000Z");
            const { service, query } = makeService(() => [
                {
                    active_until: new Date("2027-01-10T10:00:00.000Z"),
                    auto_renew: true,
                },
            ]);

            await expect(service.getSubscription(7, now)).resolves.toEqual({
                active: true,
                activeUntil: "2027-01-10T10:00:00.000Z",
                autoRenew: true,
                recurringAvailable: false,
            });
            // A test month counts only while the shop is in test mode.
            expect(query.mock.calls[0][0]).toContain(
                `(NOT "is_test" OR $2::boolean)`,
            );
            expect(query.mock.calls[0][1]).toEqual([7, true]);
        });

        it("reports an expired or missing subscription as inactive", async () => {
            const now = new Date("2026-12-10T10:00:00.000Z");
            const expired = makeService(() => [
                {
                    active_until: new Date("2026-12-01T10:00:00.000Z"),
                    auto_renew: true,
                },
            ]);
            const missing = makeService(() => []);

            await expect(
                expired.service.getSubscription(7, now),
            ).resolves.toMatchObject({ active: false, autoRenew: false });
            await expect(
                missing.service.getSubscription(7, now),
            ).resolves.toEqual({
                active: false,
                activeUntil: null,
                autoRenew: false,
                recurringAvailable: false,
            });
        });

        it("switches auto-renewal off and keeps the paid period", async () => {
            const { service, query } = makeService();

            await service.cancelAutoRenew(7);

            const [sql, parameters] = query.mock.calls[0];
            expect(sql).toMatch(/SET "auto_renew" = false/);
            expect(sql).not.toMatch(/active_until/);
            expect(parameters).toEqual([7]);
        });
    });

    describe("refinement form", () => {
        const form = {
            invId: 1000,
            priceSegment: "middle" as const,
            contactName: "Мария",
            contact: "@maria",
            contactTime: "после 18:00",
            comment: "Нужен диван побольше",
        };

        it("stores the form for the owner's paid order and emails the team", async () => {
            const { service, query, mail } = makeService((sql) =>
                sql.includes(`INSERT INTO "designer_request"`)
                    ? [{ project_id: null }]
                    : [],
            );

            await service.createDesignerRequest(user, form);

            const [sql, parameters] = query.mock.calls[0];
            expect(sql).toMatch(/o\."product" = 'designer_service'/);
            // A named project must be the buyer's own.
            expect(sql).toContain(
                `(SELECT p."id" FROM "project" p WHERE p."id" = $8::uuid AND p."owner_user_id" = $2)`,
            );
            expect(sql).toMatch(/o\."status" = 'paid'/);
            expect(sql).toMatch(/ON CONFLICT \("order_id"\) DO NOTHING/);
            expect(parameters).toEqual([
                "1000",
                7,
                "middle",
                "Мария",
                "@maria",
                "после 18:00",
                "Нужен диван побольше",
                null,
            ]);
            expect(mail.send).toHaveBeenCalledWith(
                expect.objectContaining({
                    to: "team@example.com",
                    subject: "Анкета к заказу доработки №1000",
                }),
            );
            expect(mail.send.mock.calls[0][0].text).toContain("средний");
        });

        it("accepts the form only once", async () => {
            const { service } = makeService((sql) =>
                sql.includes(`FROM "designer_request" r`)
                    ? [{ id: "request" }]
                    : [],
            );

            await expect(
                service.createDesignerRequest(user, form),
            ).rejects.toBeInstanceOf(ConflictException);
        });

        it("answers 404 when there is no paid refinement order", async () => {
            const { service, mail } = makeService(() => []);

            await expect(
                service.createDesignerRequest(user, form),
            ).rejects.toBeInstanceOf(NotFoundException);
            expect(mail.send).not.toHaveBeenCalled();
        });
    });
});
