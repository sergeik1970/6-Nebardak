import {
    buildPaymentUrl,
    buildReceipt,
    buildRecurringForm,
    encodeReceipt,
    formatOutSum,
    hashHex,
    parseOpState,
    parseOutSum,
    paymentSignature,
    pickShp,
    resultSignature,
    shpSuffix,
    signaturesMatch,
} from "./robokassa";
import { PAYMENT_PRODUCTS } from "./products";

// Expected digests were computed outside Node with
// `printf '%s' '<string>' | openssl dgst -<algorithm>`.
const RESULT_STRING = "500.00:1000:pass2:Shp_product=subscription_month";
const RESULT_DIGESTS = {
    md5: "759bef24ae26531a077daac67c476a0e",
    sha1: "a870abe237b7e93527dead14c5dc9a137094482c",
    sha256: "7748cddf9caf3995a20616313ec32af83117fcb7eb188e85a9f7545b6fe47c41",
    sha384: "afbfb64235f6e0db6b9ae1bb59c6cadad9e80c2f02375bbe146f42205f273b6e403846deb4f213f8f147e1ef3c436313",
    sha512: "abd9e9284357d11742783db2f09f3b828317051485b33bed2d0b5e0c4c638c78ebda7e2a16cab436599401f379ba06253a28a870a2cf04b721a27c51faa494f8",
    ripemd160: "6d790883ca9a2775c430f06d5525ccfb635fd9b5",
} as const;

const RECEIPT_JSON =
    '{"sno":"usn_income","items":[{"name":"Своя комната","quantity":1,"sum":500,"payment_method":"full_payment","payment_object":"service","tax":"none"}]}';
const RECEIPT_ENCODED =
    "%7B%22sno%22%3A%22usn_income%22%2C%22items%22%3A%5B%7B%22name%22%3A%22%D0%A1%D0%B2%D0%BE%D1%8F%20%D0%BA%D0%BE%D0%BC%D0%BD%D0%B0%D1%82%D0%B0%22%2C%22quantity%22%3A1%2C%22sum%22%3A500%2C%22payment_method%22%3A%22full_payment%22%2C%22payment_object%22%3A%22service%22%2C%22tax%22%3A%22none%22%7D%5D%7D";

describe("Robokassa signatures", () => {
    it.each(Object.entries(RESULT_DIGESTS))(
        "hashes with %s like openssl",
        (algorithm, digest) => {
            expect(
                hashHex(
                    algorithm as keyof typeof RESULT_DIGESTS,
                    RESULT_STRING,
                ),
            ).toBe(digest);
        },
    );

    it.each(Object.entries(RESULT_DIGESTS))(
        "signs a ResultURL notification with %s: OutSum:InvId:Password2:Shp_*",
        (algorithm, digest) => {
            expect(
                resultSignature(algorithm as keyof typeof RESULT_DIGESTS, {
                    outSum: "500.00",
                    invId: "1000",
                    password2: "pass2",
                    shp: { Shp_product: "subscription_month" },
                }),
            ).toBe(digest);
        },
    );

    it("signs a payment without a receipt: MerchantLogin:OutSum:InvId:Password1:Shp_*", () => {
        expect(
            paymentSignature("md5", {
                merchantLogin: "demo",
                outSum: "500.00",
                invId: "1000",
                password1: "pass1",
                shp: { Shp_product: "subscription_month" },
            }),
        ).toBe("09f2bad341312727c54c60cb28173c1b");
    });

    it("signs the URL-encoded receipt between InvId and Password1", () => {
        const input = {
            merchantLogin: "demo",
            outSum: "500.00",
            invId: "1000",
            receipt: RECEIPT_ENCODED,
            password1: "pass1",
            shp: { Shp_product: "subscription_month" },
        };

        expect(paymentSignature("md5", input)).toBe(
            "18a1363c9f778058706dc39a0c343b1a",
        );
        expect(paymentSignature("sha256", input)).toBe(
            "9f189bc9352c904c0118418cccca43d187f6cf734c67e12addc384977157086d",
        );
    });

    it("sorts Shp_ parameters by name after the password (the docs' example)", () => {
        expect(
            resultSignature("md5", {
                outSum: "100.00",
                invId: "7",
                password2: "pass2",
                shp: { Shp_oplata: "1", Shp_login: "Vasya" },
            }),
        ).toBe("ca63aa5ac341ea50a7d6fd43cf3b3fc1");
        expect(
            shpSuffix({ Shp_b: "2", Shp_B: "3", Shp_a: "1", other: "x" }),
        ).toEqual(["Shp_B=3", "Shp_a=1", "Shp_b=2"]);
    });

    it("keeps only well-formed Shp_ names from a notification", () => {
        expect(
            pickShp({
                OutSum: "1",
                Shp_product: "designer_service",
                "Shp_bad-name": "x",
                shp_lower: "y",
            }),
        ).toEqual({ Shp_product: "designer_service" });
    });

    it("compares signatures case-insensitively and rejects other lengths", () => {
        const digest = RESULT_DIGESTS.md5;

        expect(signaturesMatch(digest, digest.toUpperCase())).toBe(true);
        expect(signaturesMatch(digest, ` ${digest} `)).toBe(true);
        expect(signaturesMatch(digest, digest.slice(1))).toBe(false);
        expect(signaturesMatch(digest, "0".repeat(32))).toBe(false);
        expect(signaturesMatch(digest, "")).toBe(false);
    });
});

describe("Robokassa amounts", () => {
    it.each([
        [50000, "500.00"],
        [300000, "3000.00"],
        [1, "0.01"],
        [12345, "123.45"],
    ])("formats %i kopecks as %s", (kopecks, outSum) => {
        expect(formatOutSum(kopecks)).toBe(outSum);
    });

    it.each([0, -1, 1.5, Number.NaN])("refuses %p kopecks", (kopecks) => {
        expect(() => formatOutSum(kopecks)).toThrow();
    });

    it.each([
        ["500", 50000],
        ["500.0", 50000],
        ["500.00", 50000],
        ["500.000000", 50000],
        ["0.01", 1],
        ["3000.50", 300050],
    ])("reads OutSum %s exactly", (value, kopecks) => {
        expect(parseOutSum(value)).toBe(kopecks);
    });

    it.each(["", "500,00", "-500", "1e3", "500.001", "abc", "500."])(
        "refuses OutSum %p",
        (value) => {
            expect(parseOutSum(value)).toBeNull();
        },
    );
});

describe("Robokassa receipt", () => {
    it("is compact JSON for one service paid in full", () => {
        expect(
            buildReceipt(
                { sno: "usn_income", tax: "none" },
                { name: "Своя комната", kopecks: 50000 },
            ),
        ).toBe(RECEIPT_JSON);
    });

    it("leaves out the tax system when it is not configured", () => {
        expect(
            JSON.parse(
                buildReceipt(
                    { tax: "vat22" },
                    { name: "Доработка", kopecks: 300000 },
                )!,
            ),
        ).toEqual({
            items: [
                {
                    name: "Доработка",
                    quantity: 1,
                    sum: 3000,
                    payment_method: "full_payment",
                    payment_object: "service",
                    tax: "vat22",
                },
            ],
        });
    });

    it.each([
        ["vat22", "vat122"],
        ["vat20", "vat120"],
        ["vat10", "vat110"],
        ["vat7", "vat107"],
        ["vat5", "vat105"],
        ["vat0", "vat0"],
        ["none", "none"],
    ] as const)(
        "names VAT %s of money paid in advance as %s",
        (tax, expected) => {
            const [item] = JSON.parse(
                buildReceipt(
                    { sno: "osn", tax },
                    {
                        name: "Доработка",
                        kopecks: 300000,
                        method: "full_prepayment",
                    },
                )!,
            ).items;

            expect(item).toMatchObject({
                sum: 3000,
                payment_method: "full_prepayment",
                tax: expected,
            });
        },
    );

    it("is not sent without a tax rate", () => {
        expect(buildReceipt(null, { name: "x", kopecks: 100 })).toBeUndefined();
    });

    it.each(Object.values(PAYMENT_PRODUCTS))(
        "names $id in full within the limits of the receipt and Description",
        (product) => {
            // 100 characters for Description, 128 for the receipt item.
            expect(product.description.length).toBeLessThanOrEqual(100);
            const receipt = buildReceipt(
                { tax: "none" },
                { name: product.description, kopecks: product.amountKopecks },
            )!;
            expect(JSON.parse(receipt).items[0].name).toBe(product.description);
        },
    );

    it("is URL-encoded once for the signature", () => {
        expect(encodeReceipt(RECEIPT_JSON)).toBe(RECEIPT_ENCODED);
        expect(decodeURIComponent(RECEIPT_ENCODED)).toBe(RECEIPT_JSON);
    });
});

describe("Robokassa requests", () => {
    it("builds a signed GET link to the payment page", () => {
        const url = new URL(
            buildPaymentUrl({
                algorithm: "md5",
                merchantLogin: "demo",
                password1: "pass1",
                kopecks: 50000,
                invId: "1000",
                description: "Подписка Своя комната на 1 месяц",
                email: "maria@example.com",
                testMode: true,
                receiptJson: RECEIPT_JSON,
                recurring: true,
                shp: { Shp_product: "subscription_month" },
            }),
        );

        expect(url.origin + url.pathname).toBe(
            "https://auth.robokassa.ru/Merchant/Index.aspx",
        );
        expect(Object.fromEntries(url.searchParams)).toEqual({
            MerchantLogin: "demo",
            OutSum: "500.00",
            InvId: "1000",
            Description: "Подписка Своя комната на 1 месяц",
            SignatureValue: "18a1363c9f778058706dc39a0c343b1a",
            Email: "maria@example.com",
            Culture: "ru",
            IsTest: "1",
            // After the query is decoded, Robokassa sees the signed string.
            Receipt: RECEIPT_ENCODED,
            Recurring: "true",
            Shp_product: "subscription_month",
        });
        expect(url.search).not.toContain("+");
    });

    it("leaves IsTest, Receipt and Recurring out of a plain live payment", () => {
        const url = new URL(
            buildPaymentUrl({
                algorithm: "md5",
                merchantLogin: "demo",
                password1: "pass1",
                kopecks: 50000,
                invId: "1000",
                description: "x".repeat(150),
                testMode: false,
                recurring: false,
                shp: { Shp_product: "subscription_month" },
            }),
        );

        expect(url.searchParams.get("SignatureValue")).toBe(
            "09f2bad341312727c54c60cb28173c1b",
        );
        expect(url.searchParams.get("Description")).toHaveLength(100);
        for (const name of ["IsTest", "Receipt", "Recurring", "Email"]) {
            expect(url.searchParams.has(name)).toBe(false);
        }
    });

    it("builds a recurring child charge without Recurring or IncCurrLabel", () => {
        const form = new URLSearchParams(
            buildRecurringForm({
                algorithm: "md5",
                merchantLogin: "demo",
                password1: "pass1",
                kopecks: 50000,
                invoiceId: "1000",
                previousInvoiceId: "900",
                description: "Подписка",
                receiptJson: RECEIPT_JSON,
                shp: { Shp_product: "subscription_month" },
            }),
        );

        expect(Object.fromEntries(form)).toEqual({
            MerchantLogin: "demo",
            InvoiceID: "1000",
            PreviousInvoiceID: "900",
            OutSum: "500.00",
            Description: "Подписка",
            Receipt: RECEIPT_ENCODED,
            // PreviousInvoiceID is not part of the signature.
            SignatureValue: "18a1363c9f778058706dc39a0c343b1a",
            Shp_product: "subscription_month",
        });
    });
});

describe("Robokassa's own record of an invoice", () => {
    const answer = (info: string, state = "100", result = "0") =>
        `<OperationStateResponse><Result><Code>${result}</Code></Result>
<State><Code>${state}</Code></State><Info>${info}</Info></OperationStateResponse>`;

    it("reports both what the client paid and what the shop received", () => {
        expect(
            parseOpState(
                answer(
                    "<IncCurrLabel>BankCardPSR</IncCurrLabel><IncSum>500.000000</IncSum><OutSum>475.50</OutSum>",
                ),
            ),
        ).toEqual({
            kind: "paid",
            paymentMethod: "BankCardPSR",
            amounts: [50000, 47550],
            stateDate: null,
        });
    });

    it("reports a paid invoice without readable amounts as having none", () => {
        expect(parseOpState(answer("<OutSum>много</OutSum>"))).toEqual({
            kind: "paid",
            paymentMethod: null,
            amounts: [],
            stateDate: null,
        });
    });

    it.each([
        // .NET writes up to seven digits of a second.
        ["2026-12-16T13:00:00.1234567+03:00", "2026-12-16T10:00:00.000Z"],
        ["2026-12-16T15:00:00+05:00", "2026-12-16T10:00:00.000Z"],
        ["2026-12-16T10:00:00Z", "2026-12-16T10:00:00.000Z"],
        // Without a zone it is Moscow time.
        ["2026-12-16T13:00:00", "2026-12-16T10:00:00.000Z"],
        // .NET's "no date".
        ["0001-01-01T00:00:00", null],
        ["2026-99-99T13:00:00", null],
        ["вчера", null],
    ])("reads the date of the payment %s as %s", (date, expected) => {
        const state = parseOpState(
            `<Result><Code>0</Code></Result>
<State><Code>100</Code><RequestDate>2026-12-20T00:00:00</RequestDate><StateDate>${date}</StateDate></State>`,
        );

        expect(state).toMatchObject({
            kind: "paid",
            stateDate: expected === null ? null : new Date(expected),
        });
    });

    it.each(["5", "20", "50", "80"])(
        "does not take state %s for a payment",
        (state) => {
            expect(
                parseOpState(answer("<OutSum>500.00</OutSum>", state)),
            ).toEqual({ kind: "unknown" });
        },
    );

    it.each([
        ["a refused signature", answer("", "", "1"), "Result.Code 1"],
        ["two operations", answer("", "", "4"), "Result.Code 4"],
        ["a new state", answer("", "30"), "State.Code 30"],
        ["no state", answer("", ""), "unreadable answer"],
        ["another page", "<html>shop@example.com</html>", "unreadable answer"],
        ["nothing", "", "unreadable answer"],
    ])("calls %s no answer and names a safe reason", (_label, xml, reason) => {
        expect(parseOpState(xml)).toEqual({ kind: "unanswered", reason });
    });
});
