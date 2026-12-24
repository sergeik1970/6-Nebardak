import { DataSource } from "typeorm";
import { getPaymentsConfig } from "../config/payments.config";
import { OperationalLogger } from "../services/OperationalLogger/operational-logger.service";
import { FinalReceiptsService } from "./final-receipts.service";
import { RelayReceiptTransport } from "./robokassa-transport";

const PAYMENT_ENV = {
    NODE_ENV: "test",
    PUBLIC_ORIGIN: "https://stilfanya.example",
    PAYMENTS_ENABLED: "true",
    PAYMENTS_NOTIFY_EMAIL: "team@example.com",
    ROBOKASSA_MERCHANT_LOGIN: "stilfanya",
    ROBOKASSA_TEST_MODE: "false",
    ROBOKASSA_TEST_PASSWORD1: "test-one",
    ROBOKASSA_TEST_PASSWORD2: "test-two",
    ROBOKASSA_PASSWORD1: "live-one",
    ROBOKASSA_PASSWORD2: "live-two",
    ROBOKASSA_HASH: "",
    ROBOKASSA_TAX: "vat22",
    ROBOKASSA_SNO: "osn",
    ROBOKASSA_RECURRING_ENABLED: "",
};

const now = new Date("2026-12-23T10:00:00.000Z");
const ATTACH = "/RoboFiscal/Receipt/Attach";
const STATUS = "/RoboFiscal/Receipt/Status";

interface Row {
    inv_id: string;
    final_receipt_id: string;
    status: string;
    note: string | null;
}

const row = (invId: string, status: string): Row => ({
    inv_id: invId,
    final_receipt_id: String(Number(invId) + 100),
    status,
    note: null,
});

/** Keeps the state of a few orders the way the three statements change it. */
function setUp(rows: Row[], postToken: jest.Mock) {
    const taken = new Set<Row>();
    const view = (order: Row) => ({
        inv_id: order.inv_id,
        final_receipt_id: order.final_receipt_id,
        final_receipt_status: order.status,
        user_email: "maria@example.com",
        product: "designer_service",
        amount_kopecks: 300000,
    });
    const query = jest.fn(async (sql: string, parameters: unknown[] = []) => {
        if (sql.includes(`WHERE "final_receipt_status" = 'waiting'`)) {
            const order = rows.find(
                (item) => item.status === "waiting" && !taken.has(item),
            );
            if (!order) return [[], 0];
            taken.add(order);
            order.status = "unknown";
            order.note = null;
            return [[view(order)], 1];
        }
        if (sql.includes(`IN ('unknown', 'sent')`)) {
            const due = rows.filter(
                (item) =>
                    ["unknown", "sent"].includes(item.status) &&
                    !taken.has(item),
            );
            return [due.map(view), due.length];
        }
        const [invId, status, note, was] = parameters;
        const order = rows.find((item) => item.inv_id === invId);
        if (order?.status !== was) return [[], 0];
        order!.status = status as string;
        order!.note = note as string | null;
        return [[], 1];
    });
    const logger = { event: jest.fn() };
    const service = new FinalReceiptsService(
        { query } as unknown as DataSource,
        logger as unknown as OperationalLogger,
        { postToken },
    );
    return {
        query,
        logger,
        run: () => service.run(now, getPaymentsConfig()!),
    };
}

const attached = (code: string) => ({
    status: 200,
    body: JSON.stringify({ ResultCode: code }),
});
const statusOf = (code: string) => ({
    status: 200,
    body: JSON.stringify({ Code: "0", Statuses: [{ Code: code }] }),
});
const payload = (call: unknown[]) =>
    JSON.parse(
        Buffer.from((call[1] as string).split(".")[0], "base64").toString(),
    );

describe("FinalReceiptsService", () => {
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

    it("sends the closing receipt of finished work once", async () => {
        const order = row("1005", "waiting");
        const postToken = jest.fn().mockResolvedValue(attached("0"));
        const { run, logger, query } = setUp([order], postToken);

        await run();

        expect(postToken).toHaveBeenCalledTimes(1);
        expect(postToken.mock.calls[0][0]).toBe(ATTACH);
        expect(payload(postToken.mock.calls[0])).toMatchObject({
            merchantId: "stilfanya",
            id: "1105",
            originId: "1005",
            sno: "osn",
            url: "https://stilfanya.example/",
            total: 3000,
            items: [{ payment_method: "full_payment", tax: "vat22" }],
            client: { email: "maria@example.com" },
        });
        expect(order).toMatchObject({ status: "sent", note: null });
        // Nothing of the client or the shop's secrets gets into the log.
        expect(JSON.stringify(logger.event.mock.calls)).toBe(
            '[["payment.final_receipt_sent",{"invId":"1005"}]]',
        );
        const claims = query.mock.calls.filter(([sql]) =>
            sql.includes("RETURNING"),
        );
        expect(claims).toHaveLength(3);
        for (const [sql] of claims) {
            expect(sql).toContain(`NOT "is_test"`);
            expect(sql).toContain("SKIP LOCKED");
        }
    });

    it("marks the order before the request leaves", async () => {
        const order = row("1005", "waiting");
        const seen: string[] = [];
        const { run } = setUp(
            [order],
            jest.fn(async () => {
                seen.push(order.status);
                return attached("0");
            }),
        );

        await run();

        expect(seen).toEqual(["unknown"]);
    });

    it.each([
        ["2", "done", null, "payment.final_receipt_done", undefined],
        ["3", "refused", "Attach 3", "payment.final_receipt_refused", "error"],
        ["8", "unknown", "Attach 8", "payment.final_receipt_unknown", "warn"],
    ])(
        "keeps Robokassa's answer %s as %s",
        async (code, status, note, event, level) => {
            const order = row("1005", "waiting");
            const { run, logger } = setUp(
                [order],
                jest.fn().mockResolvedValue(attached(code)),
            );

            await run();

            expect(order).toMatchObject({ status, note });
            const call = logger.event.mock.calls[0];
            expect(call[0]).toBe(event);
            expect(call[2]).toBe(level);
        },
    );

    it("does not repeat a receipt whose answer was lost", async () => {
        const order = row("1005", "waiting");
        const postToken = jest.fn().mockRejectedValue(
            Object.assign(new Error("read 10.0.0.1 secret"), {
                code: "ECONNRESET",
            }),
        );
        const { run, logger } = setUp([order], postToken);

        await run();

        expect(order).toMatchObject({ status: "unknown", note: "ECONNRESET" });
        expect(JSON.stringify(logger.event.mock.calls)).not.toContain("secret");

        // The next run only asks.
        const later = setUp([order], postToken);
        await later.run();
        expect(postToken.mock.calls.map(([path]) => path)).toEqual([
            ATTACH,
            STATUS,
        ]);
        expect(order.status).toBe("unknown");
    });

    it("keeps everything waiting while Robokassa cannot be reached", async () => {
        const rows = [row("1005", "waiting"), row("1006", "waiting")];
        // The real transport: there is no relay in the tests.
        const real = new RelayReceiptTransport();
        const postToken = jest.fn((path: string, body: string) =>
            real.postToken(path, body),
        );
        const { run, logger } = setUp(rows, postToken);

        await run();

        expect(postToken).toHaveBeenCalledTimes(1);
        expect(rows.map(({ status }) => status)).toEqual([
            "waiting",
            "waiting",
        ]);
        expect(rows[0].note).toMatch(/^(ENOTFOUND|EAI_AGAIN)$/);
        expect(logger.event).toHaveBeenCalledWith(
            "payment.final_receipt_not_sent",
            { invId: "1005", reason: rows[0].note },
            "warn",
        );
    });

    it.each([
        ["sent", statusOf("Done"), "done", null],
        ["unknown", statusOf("Done"), "done", null],
        ["unknown", statusOf("Wait"), "sent", null],
        ["sent", statusOf("Wait"), "sent", null],
        ["sent", statusOf("Fail"), "refused", "Fail"],
        ["sent", { status: 502, body: "" }, "sent", "HTTP 502"],
        ["unknown", statusOf("None"), "unknown", "no status"],
    ])(
        "asks about a receipt that is %s: %j",
        async (status, answer, expected, note) => {
            const order = row("1005", status);
            const postToken = jest.fn().mockResolvedValue(answer);
            const { run } = setUp([order], postToken);

            await run();

            expect(postToken).toHaveBeenCalledTimes(1);
            expect(postToken.mock.calls[0][0]).toBe(STATUS);
            expect(payload(postToken.mock.calls[0])).toEqual({
                merchantId: "stilfanya",
                id: "1105",
            });
            expect(order).toMatchObject({ status: expected, note });
        },
    );

    it("does nothing in test mode", async () => {
        process.env.ROBOKASSA_TEST_MODE = "true";
        const { run, query } = setUp([row("1005", "waiting")], jest.fn());

        await run();

        expect(query).not.toHaveBeenCalled();
    });

    it("sends nothing when the company prints receipts itself", async () => {
        process.env.ROBOKASSA_TAX = "off";
        process.env.ROBOKASSA_SNO = "";
        const order = row("1005", "waiting");
        const postToken = jest.fn();
        const { run } = setUp([order], postToken);

        await run();

        expect(postToken).not.toHaveBeenCalled();
        expect(order.status).toBe("waiting");
    });
});
