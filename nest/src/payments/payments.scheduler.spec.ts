import { DataSource } from "typeorm";
import { getPaymentsConfig } from "../config/payments.config";
import { MailService } from "../services/MailService/mail.service";
import { OperationalLogger } from "../services/OperationalLogger/operational-logger.service";
import { FinalReceiptsService } from "./final-receipts.service";
import { MAX_FAILED_CHARGES, PaymentsScheduler } from "./payments.scheduler";
import { PaymentsService, ResultRejectedError } from "./payments.service";
import { hashHex, paymentSignature } from "./robokassa";
import { RobokassaTransport } from "./robokassa-transport";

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
    ROBOKASSA_RECURRING_ENABLED: "true",
};

const now = new Date("2026-12-16T10:00:00.000Z");
const activeUntil = new Date("2026-12-17T08:00:00.000Z");

type Handler = (sql: string, parameters: unknown[]) => unknown;

/** Answers like PostgreSQL through TypeORM: UPDATE … RETURNING → [rows, count]. */
function database(
    overrides: {
        due?: unknown[];
        claimed?: boolean;
        stopped?: unknown[];
        reminders?: unknown[];
        pending?: unknown[];
        unconfirmed?: unknown[];
    } = {},
): Handler {
    return (sql) => {
        if (sql.includes(`SET "state_asked_at"`)) {
            const rows = overrides.unconfirmed ?? [];
            return [rows, rows.length];
        }
        if (sql.includes(`SELECT "inv_id", "user_id" FROM "payment_order"`)) {
            return overrides.pending ?? [];
        }
        if (sql.includes(`SET "status" = 'failed'`)) {
            return [[{ inv_id: "1005" }], 1];
        }
        if (sql.includes(`SELECT s."user_id", s."recurring_parent_inv_id"`)) {
            return (
                overrides.due ?? [
                    {
                        user_id: 7,
                        recurring_parent_inv_id: "1000",
                        email: "maria@example.com",
                    },
                ]
            );
        }
        if (sql.includes(`SET "last_charge_at"`)) {
            return overrides.claimed === false
                ? [[], 0]
                : [[{ user_id: 7 }], 1];
        }
        if (sql.includes(`INSERT INTO "payment_order"`)) {
            return [{ inv_id: "1005" }];
        }
        if (sql.includes(`SET "auto_renew" = false`)) {
            const rows = overrides.stopped ?? [];
            return [rows, rows.length];
        }
        if (sql.includes(`SET "reminder_sent_for"`)) {
            const rows = overrides.reminders ?? [];
            return [rows, rows.length];
        }
        return [[], 0];
    };
}

function makeScheduler(
    handler: Handler = database(),
    transport: RobokassaTransport = {
        postForm: jest.fn().mockResolvedValue({ status: 200, body: "OK1005" }),
    },
) {
    const query = jest.fn(async (sql: string, parameters: unknown[] = []) =>
        handler(sql, parameters),
    );
    const dataSource = { query } as unknown as DataSource;
    const mail = { send: jest.fn().mockResolvedValue(undefined) };
    const logger = { event: jest.fn() };
    const payments = {
        settleConfirmedCharge: jest.fn().mockResolvedValue(undefined),
        settleMissedNotice: jest.fn().mockResolvedValue(true),
        resendTeamLetters: jest.fn().mockResolvedValue(undefined),
    };
    const finalReceipts = { run: jest.fn().mockResolvedValue(undefined) };
    const scheduler = new PaymentsScheduler(
        dataSource,
        mail as unknown as MailService,
        logger as unknown as OperationalLogger,
        payments as unknown as PaymentsService,
        finalReceipts as unknown as FinalReceiptsService,
        transport,
    );
    return {
        scheduler,
        query,
        mail,
        logger,
        transport,
        payments,
        finalReceipts,
    };
}

const sqlOf = (query: jest.Mock): string[] =>
    query.mock.calls.map(([sql]: [string]) => sql);

describe("PaymentsScheduler", () => {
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

    it("does nothing while payments are off", async () => {
        process.env.PAYMENTS_ENABLED = "false";
        const { scheduler, query, transport, finalReceipts } = makeScheduler();

        await scheduler.runOnce(now);
        await scheduler.recoverOnce(now);

        expect(query).not.toHaveBeenCalled();
        expect(transport.postForm).not.toHaveBeenCalled();
        expect(finalReceipts.run).not.toHaveBeenCalled();
    });

    it("sends second receipts even when the letters to the team fail", async () => {
        const { scheduler, payments, finalReceipts, logger } = makeScheduler();
        payments.resendTeamLetters.mockRejectedValue(new TypeError("down"));

        await scheduler.recoverOnce(now);

        expect(finalReceipts.run).toHaveBeenCalledWith(
            now,
            getPaymentsConfig(),
        );
        expect(logger.event).toHaveBeenCalledWith(
            "payment.scheduler_failed",
            { reason: "TypeError" },
            "error",
        );
    });

    it("starts no timers in tests or while payments are off", () => {
        jest.useFakeTimers();
        try {
            const { scheduler, query } = makeScheduler();
            scheduler.onApplicationBootstrap();
            process.env.PAYMENTS_ENABLED = "false";
            scheduler.onApplicationBootstrap();
            jest.advanceTimersByTime(3 * 60 * 60_000);

            expect(query).not.toHaveBeenCalled();
            scheduler.onApplicationShutdown();
        } finally {
            jest.useRealTimers();
        }
    });

    it("runs the upkeep every hour and the recovery every ten minutes", () => {
        jest.useFakeTimers();
        const nodeEnv = process.env.NODE_ENV;
        try {
            const { scheduler } = makeScheduler();
            const upkeep = jest
                .spyOn(scheduler, "runOnce")
                .mockResolvedValue(undefined);
            const recovery = jest
                .spyOn(scheduler, "recoverOnce")
                .mockResolvedValue(undefined);
            process.env.NODE_ENV = "development";
            scheduler.onApplicationBootstrap();
            jest.advanceTimersByTime(60 * 60_000);

            // Both also run once shortly after the start.
            expect(upkeep).toHaveBeenCalledTimes(2);
            expect(recovery).toHaveBeenCalledTimes(7);

            scheduler.onApplicationShutdown();
            jest.advanceTimersByTime(60 * 60_000);
            expect(upkeep).toHaveBeenCalledTimes(2);
            expect(recovery).toHaveBeenCalledTimes(7);
        } finally {
            process.env.NODE_ENV = nodeEnv;
            jest.useRealTimers();
        }
    });

    it("asks Robokassa for a child charge through the relay transport", async () => {
        const { scheduler, query, transport, logger } = makeScheduler();

        await scheduler.runOnce(now);

        const insert = query.mock.calls.find(([sql]: [string]) =>
            sql.includes(`INSERT INTO "payment_order"`),
        );
        expect(insert?.[1]).toEqual([
            7,
            "maria@example.com",
            "subscription_month",
            50000,
            true,
            "1000",
            null,
        ]);
        expect(transport.postForm).toHaveBeenCalledTimes(1);
        const [path, body] = (transport.postForm as jest.Mock).mock.calls[0];
        expect(path).toBe("/Merchant/Recurring");
        const form = new URLSearchParams(body as string);
        expect(form.get("MerchantLogin")).toBe("stilfanya");
        expect(form.get("InvoiceID")).toBe("1005");
        expect(form.get("PreviousInvoiceID")).toBe("1000");
        expect(form.get("OutSum")).toBe("500.00");
        expect(form.get("Shp_product")).toBe("subscription_month");
        expect(form.has("Receipt")).toBe(false);
        expect(form.get("SignatureValue")).toBe(
            paymentSignature("md5", {
                merchantLogin: "stilfanya",
                outSum: "500.00",
                invId: "1005",
                password1: "test-one",
                shp: { Shp_product: "subscription_month" },
            }),
        );
        // Accepted only means created: no failure is recorded, nothing paid.
        expect(
            sqlOf(query).some((sql) =>
                sql.includes(`SET "failed_charges" = "failed_charges" + 1`),
            ),
        ).toBe(false);
        expect(
            sqlOf(query).some((sql) => sql.includes(`"status" = 'paid'`)),
        ).toBe(false);
        expect(logger.event).toHaveBeenCalledWith(
            "payment.recurring_requested",
            { invId: "1005", userId: 7 },
        );
        expect(JSON.stringify(logger.event.mock.calls)).not.toContain(
            "test-one",
        );
    });

    it("names the subscription on the receipt of a child charge", async () => {
        const tax = process.env.ROBOKASSA_TAX;
        process.env.ROBOKASSA_TAX = "none";
        try {
            const { scheduler, transport } = makeScheduler();

            await scheduler.runOnce(now);

            const [, body] = (transport.postForm as jest.Mock).mock.calls[0];
            const receipt = new URLSearchParams(body as string).get("Receipt")!;
            expect(JSON.parse(decodeURIComponent(receipt)).items[0].name).toBe(
                "Подписка Своя комната на 1 месяц",
            );
        } finally {
            process.env.ROBOKASSA_TAX = tax;
        }
    });

    it.each([
        ["an error answer", { status: 200, body: "ERROR" }],
        ["an answer for another invoice", { status: 200, body: "OK999" }],
        ["an HTTP error", { status: 500, body: "OK1005" }],
    ])("counts %s as a failed attempt", async (_label, response) => {
        const { scheduler, query } = makeScheduler(database(), {
            postForm: jest.fn().mockResolvedValue(response),
        });

        await scheduler.runOnce(now);

        const statements = sqlOf(query);
        expect(
            statements.some(
                (sql) =>
                    sql.includes(`SET "status" = 'failed'`) &&
                    sql.includes(`"inv_id" = $1`),
            ),
        ).toBe(true);
        expect(
            statements.some((sql) =>
                sql.includes(`SET "failed_charges" = "failed_charges" + 1`),
            ),
        ).toBe(true);
    });

    it("counts an unreachable relay as a failed attempt", async () => {
        const refused = Object.assign(new Error("connect ECONNREFUSED"), {
            code: "ECONNREFUSED",
        });
        const { scheduler, query, logger } = makeScheduler(database(), {
            postForm: jest.fn().mockRejectedValue(refused),
        });

        await scheduler.runOnce(now);

        expect(
            sqlOf(query).some((sql) =>
                sql.includes(`SET "failed_charges" = "failed_charges" + 1`),
            ),
        ).toBe(true);
        expect(logger.event).toHaveBeenCalledWith(
            "payment.recurring_refused",
            { invId: "1005", userId: 7, status: 0 },
            "warn",
        );
    });

    it("keeps a charge pending when the answer is lost after sending", async () => {
        const { scheduler, query, logger } = makeScheduler(database(), {
            postForm: jest
                .fn()
                .mockRejectedValue(new Error("Robokassa request timed out")),
        });

        await scheduler.runOnce(now);

        // Robokassa may have debited the card: no failure, no new attempt
        // until OpStateExt tells what happened.
        const statements = sqlOf(query);
        expect(
            statements.some((sql) => sql.includes(`SET "status" = 'failed'`)),
        ).toBe(false);
        expect(
            statements.some((sql) =>
                sql.includes(`SET "failed_charges" = "failed_charges" + 1`),
            ),
        ).toBe(false);
        expect(logger.event).toHaveBeenCalledWith(
            "payment.recurring_unconfirmed",
            { invId: "1005", userId: 7 },
            "warn",
        );
    });

    it("does not charge a subscription another run already claimed", async () => {
        const { scheduler, query, transport } = makeScheduler(
            database({ claimed: false }),
        );

        await scheduler.runOnce(now);

        expect(
            sqlOf(query).some((sql) =>
                sql.includes(`INSERT INTO "payment_order"`),
            ),
        ).toBe(false);
        expect(transport.postForm).not.toHaveBeenCalled();
    });

    it("selects only renewing subscriptions due within a day and without a pending charge", async () => {
        const { scheduler, query } = makeScheduler(database({ due: [] }));

        await scheduler.runOnce(now);

        const select = query.mock.calls.find(([sql]: [string]) =>
            sql.includes(`SELECT s."user_id", s."recurring_parent_inv_id"`),
        );
        expect(select?.[0]).toContain(`s."auto_renew"`);
        expect(select?.[0]).toContain(`interval '24 hours'`);
        expect(select?.[0]).toContain(`o."status" = 'pending'`);
        // Long-expired subscriptions and the other mode's months are skipped.
        expect(select?.[0]).toContain(
            `s."active_until" > $1::timestamptz - interval '3 days'`,
        );
        expect(select?.[0]).toContain(`s."is_test" = $3::boolean`);
        expect(select?.[1]).toEqual([now, MAX_FAILED_CHARGES, true]);
    });

    it("switches auto-renewal off after three failed days and tells the user", async () => {
        const { scheduler, query, mail } = makeScheduler(
            database({
                due: [],
                stopped: [
                    {
                        user_id: 7,
                        active_until: activeUntil,
                        email: "maria@example.com",
                        name: "Мария",
                    },
                ],
            }),
        );

        await scheduler.runOnce(now);

        const stop = query.mock.calls.find(([sql]: [string]) =>
            sql.includes(`SET "auto_renew" = false`),
        );
        expect(stop?.[1]).toEqual([now, 3]);
        expect(mail.send).toHaveBeenCalledTimes(1);
        const letter = mail.send.mock.calls[0][0];
        expect(letter.to).toBe("maria@example.com");
        expect(letter.subject).toBe(
            "Не удалось продлить подписку «Своя комната»",
        );
        expect(letter.text).toContain("https://stilfanya.example/pricing");
    });

    describe("a child charge without a notification", () => {
        const pending = [{ inv_id: "1004", user_id: 7 }];
        const opState = (state: string, result = "0") =>
            `<?xml version="1.0" encoding="utf-8"?>
<OperationStateResponse xmlns="http://merchant.roboxchange.com/WebService/">
  <Result><Code>${result}</Code></Result>
  <State><Code>${state}</Code><RequestDate>2026-12-16T10:00:00</RequestDate></State>
  <Info><IncCurrLabel>BankCardPSR</IncCurrLabel></Info>
</OperationStateResponse>`;

        it("asks OpStateExt with a Password#2 signature", async () => {
            const postForm = jest
                .fn()
                .mockResolvedValue({ status: 200, body: opState("5") });
            const { scheduler, query } = makeScheduler(
                database({ due: [], pending }),
                { postForm },
            );

            await scheduler.runOnce(now);

            const select = query.mock.calls.find(([sql]: [string]) =>
                sql.includes(`SELECT "inv_id", "user_id" FROM "payment_order"`),
            );
            expect(select?.[0]).toContain(`interval '23 hours'`);
            expect(select?.[1]).toEqual([now, true]);
            const [path, body] = postForm.mock.calls[0];
            expect(path).toBe("/Merchant/WebService/Service.asmx/OpStateExt");
            const form = new URLSearchParams(body as string);
            expect(form.get("InvoiceID")).toBe("1004");
            expect(form.get("Signature")).toBe(
                hashHex("md5", "stilfanya:1004:test-two"),
            );
        });

        it("adds the month when Robokassa reports it paid", async () => {
            const { scheduler, payments, query } = makeScheduler(
                database({ due: [], pending }),
                {
                    postForm: jest.fn().mockResolvedValue({
                        status: 200,
                        body: opState("100"),
                    }),
                },
            );

            await scheduler.runOnce(now);

            expect(payments.settleConfirmedCharge).toHaveBeenCalledWith(
                "1004",
                "BankCardPSR",
            );
            expect(
                sqlOf(query).some((sql) =>
                    sql.includes(`SET "status" = 'failed'`),
                ),
            ).toBe(false);
        });

        it.each([
            ["cancelled", opState("10")],
            ["refused", opState("60")],
            ["never created", opState("", "3")],
        ])("counts a %s charge as failed", async (_label, xml) => {
            const { scheduler, query, payments } = makeScheduler(
                database({ due: [], pending }),
                {
                    postForm: jest
                        .fn()
                        .mockResolvedValue({ status: 200, body: xml }),
                },
            );

            await scheduler.runOnce(now);

            const fail = query.mock.calls.find(([sql]: [string]) =>
                sql.includes(`SET "status" = 'failed'`),
            );
            expect(fail?.[1]).toEqual(["1004"]);
            expect(
                sqlOf(query).some((sql) =>
                    sql.includes(`SET "failed_charges" = "failed_charges" + 1`),
                ),
            ).toBe(true);
            expect(payments.settleConfirmedCharge).not.toHaveBeenCalled();
        });

        it.each([
            ["still in progress", { status: 200, body: opState("50") }],
            ["a bad signature", { status: 200, body: opState("", "1") }],
            ["an HTTP error", { status: 500, body: "" }],
            ["an unreadable answer", { status: 200, body: "<html>" }],
        ])("leaves it pending on %s", async (_label, response) => {
            const { scheduler, query, logger } = makeScheduler(
                database({ due: [], pending }),
                { postForm: jest.fn().mockResolvedValue(response) },
            );

            await scheduler.runOnce(now);

            expect(
                sqlOf(query).some((sql) =>
                    sql.includes(`SET "status" = 'failed'`),
                ),
            ).toBe(false);
            expect(logger.event).toHaveBeenCalledWith(
                "payment.recurring_state_unknown",
                { invId: "1004", userId: 7 },
                "warn",
            );
        });
    });

    describe("a first payment without a notification", () => {
        const unconfirmed = [{ inv_id: "1010" }];
        const opState = (state: string, info = "", result = "0") => ({
            status: 200,
            body: `<OperationStateResponse><Result><Code>${result}</Code></Result>
<State><Code>${state}</Code><StateDate>2026-12-16T12:30:00+03:00</StateDate></State><Info>${info}</Info></OperationStateResponse>`,
        });
        const paid = opState(
            "100",
            "<IncCurrLabel>BankCardPSR</IncCurrLabel><IncSum>500.00</IncSum><OutSum>500.00</OutSum>",
        );

        beforeEach(() => {
            process.env.ROBOKASSA_TEST_MODE = "false";
            process.env.ROBOKASSA_PASSWORD1 = "live-one";
            process.env.ROBOKASSA_PASSWORD2 = "live-two";
            // Lost notices are looked for whether or not renewals are on.
            process.env.ROBOKASSA_RECURRING_ENABLED = "false";
        });

        it("is settled once Robokassa reports it paid", async () => {
            const postForm = jest.fn().mockResolvedValue(paid);
            const { scheduler, payments, logger } = makeScheduler(
                database({ unconfirmed }),
                { postForm },
            );

            await scheduler.recoverOnce(now);

            const [path, body] = postForm.mock.calls[0];
            expect(path).toBe("/Merchant/WebService/Service.asmx/OpStateExt");
            const form = new URLSearchParams(body as string);
            expect(form.get("InvoiceID")).toBe("1010");
            expect(form.get("Signature")).toBe(
                hashHex("md5", "stilfanya:1010:live-two"),
            );
            expect(payments.settleMissedNotice).toHaveBeenCalledWith(
                "1010",
                [50000, 50000],
                "BankCardPSR",
                new Date("2026-12-16T09:30:00.000Z"),
            );
            expect(logger.event).toHaveBeenCalledWith(
                "payment.missed_notice_recovered",
                { invId: "1010" },
                "warn",
            );
        });

        it("is not called recovered when the notification came first", async () => {
            const { scheduler, payments, logger } = makeScheduler(
                database({ unconfirmed }),
                { postForm: jest.fn().mockResolvedValue(paid) },
            );
            payments.settleMissedNotice.mockResolvedValue(false);

            await scheduler.recoverOnce(now);

            expect(logger.event).not.toHaveBeenCalled();
        });

        it.each([
            ["not paid yet", opState("5")],
            ["cancelled", opState("10")],
            ["money on hold", opState("20")],
            ["being credited", opState("50")],
            ["returned", opState("60")],
            ["held for a check", opState("80")],
            ["never opened", opState("", "", "3")],
        ])("stays pending without a word on %s", async (_label, response) => {
            const { scheduler, query, payments, logger } = makeScheduler(
                database({ unconfirmed }),
                { postForm: jest.fn().mockResolvedValue(response) },
            );

            await scheduler.recoverOnce(now);

            expect(payments.settleMissedNotice).not.toHaveBeenCalled();
            // Only the note of when it was asked: the status is not touched.
            expect(sqlOf(query)).toHaveLength(1);
            expect(sqlOf(query)[0]).toMatch(
                /^UPDATE "payment_order" SET "state_asked_at" = \$1\s+WHERE/,
            );
            expect(logger.event).not.toHaveBeenCalled();
        });

        it.each([
            [
                "ECONNREFUSED",
                () =>
                    Promise.reject(
                        Object.assign(new Error("connect 10.0.0.1:8443"), {
                            code: "ECONNREFUSED",
                        }),
                    ),
            ],
            ["TypeError", () => Promise.reject(new TypeError("secret"))],
            [
                "HTTP 500",
                () => Promise.resolve({ status: 500, body: "maria@example" }),
            ],
            ["Result.Code 1", () => Promise.resolve(opState("", "", "1"))],
            [
                "unreadable answer",
                () => Promise.resolve({ status: 200, body: "<html>secret" }),
            ],
        ])(
            "stays pending with one warning a run on %s",
            async (reason, postForm) => {
                const { scheduler, query, payments, logger } = makeScheduler(
                    database({
                        unconfirmed: [{ inv_id: "1010" }, { inv_id: "1011" }],
                    }),
                    { postForm },
                );

                await scheduler.recoverOnce(now);

                expect(payments.settleMissedNotice).not.toHaveBeenCalled();
                expect(sqlOf(query)).toHaveLength(1);
                expect(logger.event.mock.calls).toEqual([
                    [
                        "payment.state_check_failed",
                        { orders: 2, reason },
                        "warn",
                    ],
                ]);
            },
        );

        it("counts only the orders nobody answered about", async () => {
            const { scheduler, payments, logger } = makeScheduler(
                database({
                    unconfirmed: ["1010", "1011", "1012", "1013"].map(
                        (inv_id) => ({ inv_id }),
                    ),
                }),
                {
                    postForm: jest
                        .fn()
                        .mockResolvedValueOnce({ status: 502, body: "" })
                        .mockResolvedValueOnce(opState("5"))
                        .mockRejectedValueOnce(
                            Object.assign(new Error("socket hang up"), {
                                code: "ECONNRESET",
                            }),
                        )
                        .mockResolvedValueOnce(paid),
                },
            );

            await scheduler.recoverOnce(now);

            expect(payments.settleMissedNotice).toHaveBeenCalledTimes(1);
            expect(logger.event).toHaveBeenCalledWith(
                "payment.state_check_failed",
                { orders: 2, reason: "HTTP 502, ECONNRESET" },
                "warn",
            );
        });

        it("goes on to the next order when one cannot be settled", async () => {
            const { scheduler, payments, logger } = makeScheduler(
                database({
                    unconfirmed: [{ inv_id: "1010" }, { inv_id: "1011" }],
                }),
                { postForm: jest.fn().mockResolvedValue(paid) },
            );
            payments.settleMissedNotice.mockRejectedValueOnce(
                new ResultRejectedError("amount-mismatch"),
            );

            await scheduler.recoverOnce(now);

            expect(payments.settleMissedNotice).toHaveBeenCalledTimes(2);
            expect(logger.event).toHaveBeenCalledWith(
                "payment.missed_notice_failed",
                { invId: "1010", reason: "amount-mismatch" },
                "error",
            );
        });

        it("asks about a bounded batch of live orders, less often as they age", async () => {
            const { scheduler, query } = makeScheduler(database());

            await scheduler.recoverOnce(now);

            const [sql, parameters] = query.mock.calls[0];
            expect(parameters).toEqual([now]);
            expect(sql).toContain(`"status" = 'pending'`);
            expect(sql).toContain(`"previous_inv_id" IS NULL`);
            expect(sql).toContain(`NOT "is_test"`);
            expect(sql).toContain(
                `"created_at" < $1::timestamptz - interval '10 minutes'`,
            );
            expect(sql).toContain(
                `"created_at" > $1::timestamptz - interval '3 days'`,
            );
            expect(sql).toContain(`LEAST(`);
            expect(sql).toContain("LIMIT 20");
            // PostgreSQL refuses window functions next to FOR UPDATE, so the
            // lock names the plain table only.
            expect(sql).toContain("FOR UPDATE OF o SKIP LOCKED");
            expect(sql).toMatch(/"user_id" IS NULL OR [^)]*<= 3/);
            // Both products: no filter by product.
            expect(sql).not.toContain(`"product"`);
        });

        it("is not looked for while the shop is in test mode", async () => {
            process.env.ROBOKASSA_TEST_MODE = "true";
            const { scheduler, query, transport, payments } = makeScheduler(
                database({ unconfirmed }),
            );

            await scheduler.recoverOnce(now);

            expect(query).not.toHaveBeenCalled();
            expect(transport.postForm).not.toHaveBeenCalled();
            expect(payments.resendTeamLetters).toHaveBeenCalledWith(now);
        });

        it("logs a database failure instead of crashing the timer", async () => {
            const { scheduler, logger } = makeScheduler(() => {
                throw new Error("connection lost");
            });

            await expect(scheduler.recoverOnce(now)).resolves.toBeUndefined();
            expect(logger.event).toHaveBeenCalledWith(
                "payment.scheduler_failed",
                { reason: "Error" },
                "error",
            );
        });
    });

    it("only reminds when recurring charges are off, without charging anyone", async () => {
        process.env.ROBOKASSA_RECURRING_ENABLED = "false";
        const { scheduler, query, mail, transport, logger } = makeScheduler(
            database({
                reminders: [
                    {
                        user_id: 7,
                        active_until: activeUntil,
                        email: "maria@example.com",
                        name: "Мария",
                    },
                ],
            }),
        );

        await scheduler.runOnce(now);

        expect(transport.postForm).not.toHaveBeenCalled();
        const statements = sqlOf(query);
        expect(statements).toHaveLength(1);
        expect(statements[0]).toContain(`SET "reminder_sent_for"`);
        expect(query.mock.calls[0][1]).toEqual([now, false, true]);
        expect(mail.send).toHaveBeenCalledTimes(1);
        expect(mail.send.mock.calls[0][0].subject).toBe(
            "Подписка «Своя комната» скоро закончится",
        );
        expect(logger.event).toHaveBeenCalledWith("payment.mail_sent", {
            kind: "subscription_reminder",
            userId: 7,
        });
    });

    it("reminds again on the next run when a letter cannot be sent", async () => {
        const { scheduler, query, mail, logger } = makeScheduler(
            database({
                due: [],
                reminders: [
                    {
                        user_id: 7,
                        active_until: activeUntil,
                        email: "maria@example.com",
                        name: "Мария",
                    },
                ],
            }),
        );
        mail.send.mockRejectedValue(
            Object.assign(new Error("smtp down"), {
                code: "EAUTH",
                responseCode: 535,
                command: "AUTH PLAIN",
            }),
        );

        await expect(scheduler.runOnce(now)).resolves.toBeUndefined();
        expect(logger.event).toHaveBeenCalledWith(
            "payment.mail_failed",
            {
                kind: "subscription_reminder",
                reason: "Error",
                code: "EAUTH",
                responseCode: 535,
                command: "AUTH PLAIN",
            },
            "error",
        );
        const release = query.mock.calls.find(([sql]: [string]) =>
            sql.includes(`SET "reminder_sent_for" = NULL`),
        );
        // Compared in the database: a JS date would lose the microseconds.
        expect(release?.[0]).toContain(`"reminder_sent_for" = "active_until"`);
        expect(release?.[1]).toEqual([7, now]);
    });

    it("reminds the others when one mark cannot be released", async () => {
        const answer = database({
            due: [],
            reminders: [7, 8].map((user_id) => ({
                user_id,
                active_until: activeUntil,
                email: `user${user_id}@example.com`,
                name: "Мария",
            })),
        });
        const { scheduler, mail, logger } = makeScheduler((sql, parameters) => {
            if (sql.includes(`SET "reminder_sent_for" = NULL`)) {
                throw new Error("connection lost");
            }
            return answer(sql, parameters);
        });
        mail.send.mockRejectedValueOnce(new Error("smtp down"));

        await scheduler.runOnce(now);

        expect(mail.send.mock.calls.map(([letter]) => letter.to)).toEqual([
            "user7@example.com",
            "user8@example.com",
        ]);
        expect(logger.event).toHaveBeenCalledWith(
            "payment.reminder_release_failed",
            { userId: 7, reason: "Error" },
            "error",
        );
        expect(logger.event).not.toHaveBeenCalledWith(
            "payment.scheduler_failed",
            expect.anything(),
            expect.anything(),
        );
    });

    it("logs a database failure instead of crashing the timer", async () => {
        const { scheduler, logger } = makeScheduler(() => {
            throw new Error("connection lost");
        });

        await expect(scheduler.runOnce(now)).resolves.toBeUndefined();
        expect(logger.event).toHaveBeenCalledWith(
            "payment.scheduler_failed",
            { reason: "Error" },
            "error",
        );
    });
});
