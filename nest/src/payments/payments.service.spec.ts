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
    ROBOKASSA_PASSWORD1: "",
    ROBOKASSA_PASSWORD2: "",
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
    receipt_method: "full_payment" | "full_prepayment" | null;
    created_at: Date;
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
    receipt_method: null,
    created_at: new Date("2026-12-16T10:00:00.000Z"),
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
        if (sql.includes("pg_try_advisory_xact_lock"))
            return [{ locked: true }];
        if (sql.includes(`o."team_notified_at" IS NULL`)) return [stored];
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
                null,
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
                        name: "Подписка Своя комната на 1 месяц",
                        quantity: 1,
                        sum: 500,
                        payment_method: "full_payment",
                        payment_object: "service",
                        tax: "none",
                    },
                ],
            });
        });

        it.each([
            ["designer_service", "full_prepayment", "vat122"],
            ["subscription_month", "full_payment", "vat22"],
        ] as const)(
            "prints and remembers the receipt of %s as %s",
            async (product, method, tax) => {
                process.env.ROBOKASSA_TAX = "vat22";
                process.env.ROBOKASSA_SNO = "osn";
                const { service, query } = makeService(() => [
                    { inv_id: "1046" },
                ]);

                const { url } = await service.checkout(user, {
                    product,
                    offerConsent: true,
                });

                const receipt = JSON.parse(
                    decodeURIComponent(
                        new URL(url).searchParams.get("Receipt")!,
                    ),
                );
                expect(receipt.sno).toBe("osn");
                expect(receipt.items).toEqual([
                    expect.objectContaining({ payment_method: method, tax }),
                ]);
                const [sql, parameters] = query.mock.calls[0];
                expect(sql).toContain(`"project_id", "receipt_method")`);
                expect(parameters[7]).toBe(method);
            },
        );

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
            // An order older than the column was marked as notified unpaid.
            expect(update[0]).toMatch(/"team_notified_at" = NULL/);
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
            // A late charge is not a wish to come back; a payment is.
            expect(upsert[0]).toMatch(
                /"cancelled_at" = CASE\s+WHEN .* OR \$4::boolean THEN s\."cancelled_at"\s+ELSE NULL END/,
            );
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

        it("logs every letter that went out", async () => {
            const { service, logger } = makeService(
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

            for (const kind of [
                "designer_order_team",
                "designer_order_client",
            ]) {
                expect(logger.event).toHaveBeenCalledWith("payment.mail_sent", {
                    kind,
                    invId: "1000",
                });
            }
        });

        it("logs why a letter failed without the server's words", async () => {
            const { service, mail, logger } = makeService(
                orderDatabase(order()),
            );
            mail.send.mockRejectedValue(
                Object.assign(new Error("maria@example.com refused"), {
                    code: "EENVELOPE",
                    response: "550 maria@example.com refused",
                    responseCode: 550,
                    command: "RCPT TO",
                }),
            );

            await service.handleResult(notification());
            await flush();

            expect(logger.event).toHaveBeenCalledWith(
                "payment.mail_failed",
                {
                    kind: "subscription_paid",
                    invId: "1000",
                    reason: "Error",
                    code: "EENVELOPE",
                    responseCode: 550,
                    command: "RCPT TO",
                },
                "error",
            );
            expect(JSON.stringify(logger.event.mock.calls)).not.toContain(
                "maria@",
            );
            expect(logger.event).not.toHaveBeenCalledWith(
                "payment.mail_sent",
                expect.anything(),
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

    describe("a first payment whose notification was lost", () => {
        const live = (overrides: Partial<OrderFixture> = {}) =>
            order({ is_test: false, ...overrides });

        beforeEach(() => {
            process.env.ROBOKASSA_TEST_MODE = "false";
            process.env.ROBOKASSA_PASSWORD1 = "live-one";
            process.env.ROBOKASSA_PASSWORD2 = "live-two";
        });

        it("is settled like a notified one: access, letters and logs", async () => {
            const { service, query, mail, logger } = makeService(
                orderDatabase(live()),
            );

            await expect(
                service.settleMissedNotice(
                    "1000",
                    [50000],
                    "BankCardPSR",
                    new Date("2026-12-16T10:04:00.000Z"),
                ),
            ).resolves.toBe(true);
            await flush();

            expect(query.mock.calls[0][0]).toMatch(/FOR UPDATE/);
            const update = query.mock.calls.find(([sql]) =>
                sql.includes(`UPDATE "payment_order"`),
            )!;
            expect(update[1]).toEqual(["order-uuid", "BankCardPSR"]);
            const upsert = query.mock.calls.find(([sql]) =>
                sql.includes(`INSERT INTO "subscription"`),
            )!;
            expect(upsert[1]).toEqual([7, false, null, false, false]);
            expect(mail.send).toHaveBeenCalledTimes(1);
            expect(logger.event).toHaveBeenCalledWith("payment.paid", {
                invId: "1000",
                product: "subscription_month",
                userId: 7,
                isTest: false,
                child: false,
            });
        });

        it("grants nothing when the notification came first", async () => {
            const { service, query, mail } = makeService(
                orderDatabase(live({ status: "paid" })),
            );

            await expect(
                service.settleMissedNotice("1000", [50000], null, null),
            ).resolves.toBe(false);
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

        it.each([
            ["another amount", live(), [49999], "amount-mismatch"],
            ["no readable amount", live(), [], "amount-mismatch"],
            ["a child charge", live({ previous_inv_id: "900" }), [50000]],
            ["a test order", live({ is_test: true }), [50000]],
        ])(
            "never settles %s",
            async (_label, stored, amounts, reason = "mode-mismatch") => {
                const { service, query } = makeService(orderDatabase(stored));

                await expect(
                    service.settleMissedNotice("1000", amounts, null, null),
                ).rejects.toMatchObject({ reason });
                expect(
                    query.mock.calls.some(([sql]) =>
                        sql.includes(`UPDATE "payment_order"`),
                    ),
                ).toBe(false);
            },
        );

        it("never takes an older payment under the same number for this one", async () => {
            // After a restore the database may give out a number once more.
            const { service, query } = makeService(orderDatabase(live()));

            await expect(
                service.settleMissedNotice(
                    "1000",
                    [50000],
                    null,
                    new Date("2026-12-16T08:59:59.000Z"),
                ),
            ).rejects.toMatchObject({ reason: "date-mismatch" });
            expect(query.mock.calls[0][0]).toContain(`"created_at"`);
            expect(
                query.mock.calls.some(([sql]) =>
                    sql.includes(`UPDATE "payment_order"`),
                ),
            ).toBe(false);
        });

        it.each([
            ["an hour of clock difference", new Date("2026-12-16T09:00:00Z")],
            ["no readable date", null],
        ])("is settled with %s", async (_label, stateDate) => {
            const { service } = makeService(orderDatabase(live()));

            await expect(
                service.settleMissedNotice("1000", [50000], null, stateDate),
            ).resolves.toBe(true);
        });

        it("never settles anything while the shop is in test mode", async () => {
            process.env.ROBOKASSA_TEST_MODE = "true";
            const { service } = makeService(orderDatabase(live()));

            await expect(
                service.settleMissedNotice("1000", [50000], null, null),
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
                    cancelled_at: null,
                },
            ]);

            await expect(service.getSubscription(7, now)).resolves.toEqual({
                active: true,
                activeUntil: "2027-01-10T10:00:00.000Z",
                autoRenew: true,
                cancelled: false,
                recurringAvailable: false,
            });
            // A test month counts only while the shop is in test mode.
            expect(query.mock.calls[0][0]).toContain(
                `(NOT "is_test" OR $2::boolean)`,
            );
            expect(query.mock.calls[0][1]).toEqual([7, true]);
        });

        it("reports a cancelled subscription as active until its end", async () => {
            const row = {
                active_until: new Date("2027-01-10T10:00:00.000Z"),
                auto_renew: false,
                cancelled_at: new Date("2026-12-24T10:00:00.000Z"),
            };
            const { service } = makeService(() => [row]);

            await expect(
                service.getSubscription(
                    7,
                    new Date("2026-12-25T10:00:00.000Z"),
                ),
            ).resolves.toMatchObject({ active: true, cancelled: true });
            // Over is over: the page then speaks of the end, not of cancelling.
            await expect(
                service.getSubscription(
                    7,
                    new Date("2027-01-11T10:00:00.000Z"),
                ),
            ).resolves.toMatchObject({ active: false, cancelled: false });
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
                cancelled: false,
                recurringAvailable: false,
            });
        });

        it("cancels the subscription and keeps the paid period", async () => {
            const { service, query } = makeService();

            await service.cancelSubscription(7);

            const [sql, parameters] = query.mock.calls[0];
            expect(sql).toMatch(/SET "auto_renew" = false/);
            // A second click keeps the first date.
            expect(sql).toContain(
                `"cancelled_at" = COALESCE("cancelled_at", now())`,
            );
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
        const letterRow = {
            inv_id: "1000",
            is_test: true,
            client_email: "maria@example.com",
            price_segment: "middle",
            contact_name: "Мария",
            contact: "@maria",
            contact_time: "после 18:00",
            comment: "Нужен диван побольше",
            project_id: null,
        };
        const formDatabase =
            (overrides: Partial<typeof letterRow> = {}): Handler =>
            (sql) => {
                if (sql.includes(`INSERT INTO "designer_request"`))
                    return [{ id: "request-uuid" }];
                if (sql.includes("pg_try_advisory_xact_lock"))
                    return [{ locked: true }];
                if (sql.includes(`r."team_notified_at" IS NULL`))
                    return [{ ...letterRow, ...overrides }];
                return [];
            };

        it("stores the form for the owner's paid order and emails the team", async () => {
            const { service, query, mail } = makeService(formDatabase());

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
                true,
            ]);
            expect(mail.send).toHaveBeenCalledWith(
                expect.objectContaining({
                    to: "team@example.com",
                    subject: "[ТЕСТ] Анкета к заказу доработки №1000",
                }),
            );
            const { text } = mail.send.mock.calls[0][0];
            for (const part of ["средний", "@maria", "после 18:00", "maria@"]) {
                expect(text).toContain(part);
            }
        });

        it("does not mark the form of a real order", async () => {
            const { service, mail } = makeService(
                formDatabase({ is_test: false }),
            );

            await service.createDesignerRequest(user, form);

            expect(mail.send.mock.calls[0][0].subject).toBe(
                "Анкета к заказу доработки №1000",
            );
        });

        it("refuses the form of a test order once the shop is live", async () => {
            process.env.ROBOKASSA_TEST_MODE = "false";
            process.env.ROBOKASSA_PASSWORD1 = "live-one";
            process.env.ROBOKASSA_PASSWORD2 = "live-two";
            const { service, query, mail } = makeService((sql) =>
                sql.startsWith(`SELECT o."is_test"`)
                    ? [{ is_test: true, request_id: null }]
                    : [],
            );

            const refused = service.createDesignerRequest(user, form);

            await expect(refused).rejects.toBeInstanceOf(ConflictException);
            await expect(refused).rejects.toThrow(/тестовый/);
            expect(query.mock.calls[0][0]).toContain(
                `(NOT o."is_test" OR $9::boolean)`,
            );
            expect(query.mock.calls[0][1]).toHaveLength(9);
            expect(query.mock.calls[0][1][8]).toBe(false);
            expect(mail.send).not.toHaveBeenCalled();
        });

        it("keeps a saved form when its letter runs into trouble", async () => {
            const { service, logger } = makeService((sql, parameters) => {
                if (sql.includes("pg_try_advisory_xact_lock"))
                    throw new Error("connection lost");
                return formDatabase()(sql, parameters);
            });

            await expect(
                service.createDesignerRequest(user, form),
            ).resolves.toBeUndefined();
            expect(logger.event).toHaveBeenCalledWith(
                "payment.notify_failed",
                { kind: "designer_request_team", reason: "Error" },
                "error",
            );
        });

        it("accepts the form only once", async () => {
            const { service } = makeService((sql) =>
                sql.startsWith(`SELECT o."is_test"`)
                    ? [{ is_test: false, request_id: "request" }]
                    : [],
            );

            const refused = service.createDesignerRequest(user, form);

            await expect(refused).rejects.toBeInstanceOf(ConflictException);
            await expect(refused).rejects.toThrow(/уже отправлена/);
        });

        it("answers 404 when there is no paid refinement order", async () => {
            const { service, mail } = makeService(() => []);

            await expect(
                service.createDesignerRequest(user, form),
            ).rejects.toBeInstanceOf(NotFoundException);
            expect(mail.send).not.toHaveBeenCalled();
        });
    });

    describe("letters to the team", () => {
        const now = new Date("2026-12-23T10:00:00.000Z");
        const missing = [
            { kind: "designer_order_team", id: "order-uuid" },
            { kind: "designer_request_team", id: "request-uuid" },
        ];
        const letters =
            (locked = true, unsent = true): Handler =>
            (sql) => {
                if (sql.includes("UNION ALL")) return missing;
                if (sql.includes("pg_try_advisory_xact_lock"))
                    return [{ locked }];
                if (!unsent) return [];
                if (sql.includes(`o."team_notified_at" IS NULL`)) {
                    return [
                        order({
                            product: "designer_service",
                            amount_kopecks: 300000,
                            is_test: false,
                        }),
                    ];
                }
                if (sql.includes(`r."team_notified_at" IS NULL`)) {
                    return [
                        {
                            inv_id: "1000",
                            is_test: false,
                            client_email: "maria@example.com",
                            price_segment: "premium",
                            contact_name: "Мария",
                            contact: "@maria",
                            contact_time: null,
                            comment: null,
                            project_id: null,
                        },
                    ];
                }
                return [[], 1];
            };
        const marks = (query: jest.Mock) =>
            query.mock.calls.filter(([sql]: [string]) =>
                sql.includes(`SET "team_notified_at" = now()`),
            );

        it("are sent again when they are missing, then marked", async () => {
            const { service, query, mail } = makeService(letters());

            await service.resendTeamLetters(now);

            expect(
                mail.send.mock.calls.map(([message]) => message.subject),
            ).toEqual([
                "Новый заказ доработки (3000 ₽) №1000",
                "Анкета к заказу доработки №1000",
            ]);
            expect(marks(query).map(([, parameters]) => parameters)).toEqual([
                ["order-uuid"],
                ["request-uuid"],
            ]);
            const [select, parameters] = query.mock.calls[0];
            expect(parameters).toEqual([now]);
            // Not the ones being sent right now, not the long forgotten ones.
            expect(select.match(/interval '5 minutes'/g)).toHaveLength(2);
            expect(select.match(/interval '14 days'/g)).toHaveLength(2);
            expect(select.match(/LIMIT 20/g)).toHaveLength(2);
        });

        it("stay unmarked while mail does not work", async () => {
            const { service, query, mail } = makeService(letters());
            mail.send.mockRejectedValue(new Error("smtp down"));

            await service.resendTeamLetters(now);

            // One broken letter does not hold back the next.
            expect(mail.send).toHaveBeenCalledTimes(2);
            expect(marks(query)).toHaveLength(0);
        });

        it.each([
            ["another run is sending them", letters(false)],
            ["another run has just sent them", letters(true, false)],
        ])("are not sent twice when %s", async (_label, handler) => {
            const { service, query, mail } = makeService(handler);

            await service.resendTeamLetters(now);

            expect(mail.send).not.toHaveBeenCalled();
            expect(marks(query)).toHaveLength(0);
        });
    });
});
