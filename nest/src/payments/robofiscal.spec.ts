import { RobokassaHash } from "../config/payments.config";
import {
    buildFinalReceipt,
    buildReceiptQuestion,
    parseAttachAnswer,
    parseStatusAnswer,
} from "./robofiscal";

const decode = (token: string): unknown =>
    JSON.parse(Buffer.from(token.split(".")[0], "base64").toString("utf8"));

const receipt = {
    algorithm: "md5" as const,
    merchantLogin: "demo",
    password1: "password_1",
    receiptId: "1010",
    invId: "1005",
    siteUrl: "https://stilfanya.example/",
    email: "maria@example.com",
    name: "Доработка плана профессионалом",
    kopecks: 300000,
    config: { sno: "osn", tax: "vat22" } as const,
};

describe("Robokassa's receipt service", () => {
    // Independent vectors from Robokassa's own SDK (sdk-rust, robofiscal_tests.rs).
    it.each<[RobokassaHash, string]>([
        ["md5", "MjdhMjA0MDQ2NDFmMjIxN2Q4NGQ2MWM5MjI0Y2YyYWE"],
        [
            "sha256",
            "ZTRhYWUyNDM2OTdhMGUxMDc2Njc5MGFhM2ExMWU4MjVjODNhMDQxNmY2ODkzOWMyMTZiY2I3N2Y2NjJlNjQ2Ng",
        ],
    ])("signs with %s like Robokassa's SDK", (algorithm, signature) => {
        expect(
            buildReceiptQuestion({
                algorithm,
                merchantLogin: "demo",
                password1: "password_1",
                receiptId: "34",
            }),
        ).toBe(`eyJtZXJjaGFudElkIjoiZGVtbyIsImlkIjoiMzQifQ.${signature}`);
    });

    it("closes a prepaid order with a receipt for the full payment", () => {
        const token = buildFinalReceipt(receipt);

        expect(decode(token)).toEqual({
            merchantId: "demo",
            id: "1010",
            originId: "1005",
            operation: "sell",
            sno: "osn",
            url: "https://stilfanya.example/",
            total: 3000,
            items: [
                {
                    name: "Доработка плана профессионалом",
                    quantity: 1,
                    sum: 3000,
                    payment_method: "full_payment",
                    payment_object: "service",
                    tax: "vat22",
                },
            ],
            client: { email: "maria@example.com" },
            // 2: the money received before is set off, nothing new is paid.
            payments: [{ type: 2, sum: 3000 }],
        });
        expect(token).not.toContain("password_1");
    });

    it("leaves out the tax system when it is not configured", () => {
        expect(
            decode(buildFinalReceipt({ ...receipt, config: { tax: "none" } })),
        ).not.toHaveProperty("sno");
    });

    it("reads the same in both base64 alphabets", () => {
        // Robokassa's SDKs disagree on "+/" or "-_", so neither may appear.
        for (const email of ["a?b~c>d@example.com", "??>>~~@example.com"]) {
            for (const name of ["Ж?".repeat(40), "щ>ю~".repeat(30)]) {
                const token = buildFinalReceipt({ ...receipt, email, name });
                expect(token).toMatch(/^[A-Za-z0-9]+\.[A-Za-z0-9]+$/);
                expect(decode(token)).toMatchObject({
                    client: { email },
                    items: [{ name }],
                });
            }
        }
    });

    it.each([
        [200, '{"ResultCode":"0","ResultDescription":"ok"}', { state: "sent" }],
        [200, '{"ResultCode":1}', { state: "sent" }],
        [200, '{"ResultCode":"2"}', { state: "done" }],
        [200, '{"ResultCode":"3"}', { state: "refused", reason: "Attach 3" }],
        [
            500,
            '{"ResultCode":"1000"}',
            { state: "refused", reason: "Attach 1000" },
        ],
        [200, '{"ResultCode":"77"}', { state: "unknown", reason: "Attach 77" }],
        [502, "<html>secret", { state: "unknown", reason: "HTTP 502" }],
        [500, '{"ResultCode":"0"}', { state: "unknown", reason: "HTTP 500" }],
        [
            200,
            "<html>secret",
            { state: "unknown", reason: "unreadable answer" },
        ],
        [200, "null", { state: "unknown", reason: "unreadable answer" }],
    ])("reads an Attach answer: %s %s", (status, body, expected) => {
        expect(parseAttachAnswer({ status, body })).toEqual(expected);
    });

    const statuses = (...codes: unknown[]) =>
        JSON.stringify({
            Code: "0",
            Description: "ok",
            Statuses: codes.map((Code) => ({ Code, FiscalDate: "x" })),
        });

    it.each([
        [200, statuses("Done"), { state: "done" }],
        [200, statuses(2), { state: "done" }],
        [200, statuses("Fail", "Done"), { state: "done" }],
        [200, statuses("Wait"), { state: "sent" }],
        [200, statuses("Fail", "Wait"), { state: "sent" }],
        [200, statuses("Fail"), { state: "refused", reason: "Fail" }],
        [
            200,
            statuses("NotProvided"),
            { state: "refused", reason: "NotProvided" },
        ],
        // Nobody says whether such a receipt exists, so nothing is repeated.
        [200, statuses(), { state: "unknown", reason: "no status" }],
        [200, statuses("None"), { state: "unknown", reason: "no status" }],
        [
            200,
            '{"Code":"1000","Description":"Error","Statuses":null}',
            { state: "unknown", reason: "Status 1000" },
        ],
        [503, statuses("Done"), { state: "unknown", reason: "HTTP 503" }],
        [200, "secret", { state: "unknown", reason: "unreadable answer" }],
    ])("reads a Status answer: %s %s", (status, body, expected) => {
        expect(parseStatusAnswer({ status, body })).toEqual(expected);
    });
});
