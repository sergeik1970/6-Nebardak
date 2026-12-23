import { createHash, timingSafeEqual } from "node:crypto";
import {
    ReceiptConfig,
    RobokassaHash,
    RobokassaTax,
} from "../config/payments.config";
import { ReceiptMethod } from "./products";

/**
 * Robokassa's signatures and request parameters (docs.robokassa.ru:
 * pay-interface, notifications-and-redirects, fiscalization,
 * recurring-payments). Pure functions: no I/O, no configuration reads.
 */

export const ROBOKASSA_HOST = "auth.robokassa.ru";
export const ROBOKASSA_PAYMENT_URL = `https://${ROBOKASSA_HOST}/Merchant/Index.aspx`;
export const ROBOKASSA_RECURRING_PATH = "/Merchant/Recurring";

/** Custom parameters come back unchanged in every notification. */
export type ShpParams = Record<string, string>;

const SHP_NAME = /^Shp_[A-Za-z0-9_]+$/;

export function hashHex(algorithm: RobokassaHash, value: string): string {
    return createHash(algorithm).update(value, "utf8").digest("hex");
}

/** 50000 kopecks → "500.00": a dot, always two decimals. */
export function formatOutSum(kopecks: number): string {
    if (!Number.isSafeInteger(kopecks) || kopecks <= 0) {
        throw new Error("OutSum must be a positive whole number of kopecks");
    }
    const rubles = Math.floor(kopecks / 100);
    const rest = String(kopecks % 100).padStart(2, "0");
    return `${rubles}.${rest}`;
}

/**
 * Parses OutSum exactly ("500", "500.0", "500.000000" → 50000) without
 * floating point. Null for anything else, including fractions of a kopeck.
 */
export function parseOutSum(value: string): number | null {
    const match = /^(\d{1,12})(?:\.(\d{1,6}))?$/.exec(value.trim());
    if (!match) return null;
    const fraction = (match[2] ?? "").padEnd(6, "0");
    if (!/^\d{2}0000$/.test(fraction)) return null;
    return Number(match[1]) * 100 + Number(fraction.slice(0, 2));
}

/** Shp_ parameters sorted by name, as Robokassa requires. */
export function sortedShp(shp: ShpParams = {}): Array<[string, string]> {
    return Object.keys(shp)
        .filter((name) => SHP_NAME.test(name))
        .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
        .map((name) => [name, shp[name]]);
}

/** The signature tail: `Shp_a=1`, `Shp_b=2`, … */
export function shpSuffix(shp: ShpParams = {}): string[] {
    return sortedShp(shp).map(([name, value]) => `${name}=${value}`);
}

/** Every Shp_ parameter of an incoming notification. */
export function pickShp(params: Record<string, string>): ShpParams {
    return Object.fromEntries(
        Object.entries(params).filter(([name]) => SHP_NAME.test(name)),
    );
}

/**
 * VAT in money received in advance is counted at the "calculated" rate
 * (22/122 for 22%): the same sum of tax, but the receipt names it differently.
 */
const PREPAYMENT_TAX: Partial<Record<RobokassaTax, string>> = {
    vat5: "vat105",
    vat7: "vat107",
    vat10: "vat110",
    vat20: "vat120",
    vat22: "vat122",
};

/**
 * The 54-FZ receipt as compact JSON: one service, paid for at once or in
 * advance. Undefined when no tax rate is configured: the payment then goes
 * without receipt data, and Robokassa does not take a rate from the cabinet
 * instead.
 */
export function buildReceipt(
    config: ReceiptConfig | null,
    item: { name: string; kopecks: number; method?: ReceiptMethod },
): string | undefined {
    if (!config) return undefined;
    const method = item.method ?? "full_payment";
    return JSON.stringify({
        ...(config.sno ? { sno: config.sno } : {}),
        items: [
            {
                name: item.name.slice(0, 128),
                quantity: 1,
                sum: Number(formatOutSum(item.kopecks)),
                payment_method: method,
                payment_object: "service",
                tax:
                    method === "full_prepayment"
                        ? PREPAYMENT_TAX[config.tax] ?? config.tax
                        : config.tax,
            },
        ],
    });
}

/**
 * The receipt is URL-encoded once; that string is both signed and sent as
 * the Receipt field (the request encoding then encodes it a second time).
 */
export function encodeReceipt(receiptJson: string): string {
    return encodeURIComponent(receiptJson);
}

export interface PaymentSignatureInput {
    merchantLogin: string;
    outSum: string;
    invId: string;
    /** Already URL-encoded (see encodeReceipt). */
    receipt?: string;
    password1: string;
    shp?: ShpParams;
}

/** MerchantLogin:OutSum:InvId[:Receipt]:Password#1[:Shp_k=v sorted]. */
export function paymentSignature(
    algorithm: RobokassaHash,
    input: PaymentSignatureInput,
): string {
    return hashHex(
        algorithm,
        [
            input.merchantLogin,
            input.outSum,
            input.invId,
            ...(input.receipt ? [input.receipt] : []),
            input.password1,
            ...shpSuffix(input.shp),
        ].join(":"),
    );
}

/**
 * A recurring child charge signs like a payment with its new InvoiceID;
 * PreviousInvoiceID stays out of the signature.
 */
export const recurringSignature = paymentSignature;

/** OutSum:InvId:Password#2[:Shp_k=v sorted], as sent to ResultURL. */
export function resultSignature(
    algorithm: RobokassaHash,
    input: {
        outSum: string;
        invId: string;
        password2: string;
        shp?: ShpParams;
    },
): string {
    return hashHex(
        algorithm,
        [
            input.outSum,
            input.invId,
            input.password2,
            ...shpSuffix(input.shp),
        ].join(":"),
    );
}

/** Case-insensitive hex comparison in constant time. */
export function signaturesMatch(expected: string, received: string): boolean {
    const a = Buffer.from(expected.toLowerCase(), "utf8");
    const b = Buffer.from(received.trim().toLowerCase(), "utf8");
    return a.length === b.length && timingSafeEqual(a, b);
}

/** application/x-www-form-urlencoded with %20 for spaces, never "+". */
export function encodeForm(
    fields: Array<[string, string | undefined]>,
): string {
    return fields
        .filter((field): field is [string, string] => field[1] !== undefined)
        .map(
            ([name, value]) =>
                `${encodeURIComponent(name)}=${encodeURIComponent(value)}`,
        )
        .join("&");
}

export interface PaymentUrlInput {
    algorithm: RobokassaHash;
    merchantLogin: string;
    password1: string;
    kopecks: number;
    invId: string;
    description: string;
    email?: string;
    testMode: boolean;
    receiptJson?: string;
    recurring: boolean;
    shp: ShpParams;
}

/**
 * The payment page as a GET link: the browser navigates there, so the
 * site's CSP form-action does not get in the way.
 */
export function buildPaymentUrl(input: PaymentUrlInput): string {
    const outSum = formatOutSum(input.kopecks);
    const receipt = input.receiptJson
        ? encodeReceipt(input.receiptJson)
        : undefined;
    const signature = paymentSignature(input.algorithm, {
        merchantLogin: input.merchantLogin,
        outSum,
        invId: input.invId,
        receipt,
        password1: input.password1,
        shp: input.shp,
    });
    const query = encodeForm([
        ["MerchantLogin", input.merchantLogin],
        ["OutSum", outSum],
        ["InvId", input.invId],
        ["Description", input.description.slice(0, 100)],
        ["SignatureValue", signature],
        ["Email", input.email],
        ["Culture", "ru"],
        ["IsTest", input.testMode ? "1" : undefined],
        ["Receipt", receipt],
        ["Recurring", input.recurring ? "true" : undefined],
        ...sortedShp(input.shp),
    ]);
    return `${ROBOKASSA_PAYMENT_URL}?${query}`;
}

export interface RecurringFormInput {
    algorithm: RobokassaHash;
    merchantLogin: string;
    password1: string;
    kopecks: number;
    invoiceId: string;
    previousInvoiceId: string;
    description: string;
    receiptJson?: string;
    shp: ShpParams;
}

/** The body of POST /Merchant/Recurring for one child charge. */
export function buildRecurringForm(input: RecurringFormInput): string {
    const outSum = formatOutSum(input.kopecks);
    const receipt = input.receiptJson
        ? encodeReceipt(input.receiptJson)
        : undefined;
    const signature = recurringSignature(input.algorithm, {
        merchantLogin: input.merchantLogin,
        outSum,
        invId: input.invoiceId,
        receipt,
        password1: input.password1,
        shp: input.shp,
    });
    return encodeForm([
        ["MerchantLogin", input.merchantLogin],
        ["InvoiceID", input.invoiceId],
        ["PreviousInvoiceID", input.previousInvoiceId],
        ["OutSum", outSum],
        ["Description", input.description.slice(0, 100)],
        ["Receipt", receipt],
        ["SignatureValue", signature],
        ...sortedShp(input.shp),
    ]);
}

export const ROBOKASSA_OP_STATE_PATH =
    "/Merchant/WebService/Service.asmx/OpStateExt";

/** The body of POST OpStateExt: MerchantLogin:InvoiceID:Password#2. */
export function buildOpStateForm(input: {
    algorithm: RobokassaHash;
    merchantLogin: string;
    password2: string;
    invoiceId: string;
}): string {
    const signature = hashHex(
        input.algorithm,
        [input.merchantLogin, input.invoiceId, input.password2].join(":"),
    );
    return encodeForm([
        ["MerchantLogin", input.merchantLogin],
        ["InvoiceID", input.invoiceId],
        ["Signature", signature],
    ]);
}

/**
 * What Robokassa knows of one invoice: "paid" (State 100), "refused"
 * (cancelled or returned, or no such operation at all), "unknown" (still in
 * progress) or "unanswered" (an error or an answer we cannot read, with a
 * reason fit for the log). A paid one comes with the readable amounts in
 * kopecks: what the client paid (IncSum) and what the shop received (OutSum).
 * They differ by Robokassa's fee, and the shop's tariff decides which of the
 * two is the invoice's price. stateDate is when it was paid.
 */
export type OpState =
    | {
          kind: "paid";
          paymentMethod: string | null;
          amounts: number[];
          stateDate: Date | null;
      }
    | { kind: "refused" }
    | { kind: "unknown" }
    | { kind: "unanswered"; reason: string };

/** Result 3: the operation was never created. */
const OP_NOT_FOUND = 3;
const STATE_PAID = 100;
/** 10 cancelled, 60 refused or returned. */
const STATES_REFUSED = new Set([10, 60]);
/** 5 not paid yet, 20 on hold, 50 being credited, 80 held for a check. */
const STATES_IN_PROGRESS = new Set([5, 20, 50, 80]);

const xmlCode = (xml: string, element: string): number | null => {
    const match = new RegExp(
        `<${element}>\\s*<Code>\\s*(\\d+)\\s*</Code>`,
    ).exec(xml);
    return match ? Number(match[1]) : null;
};

const xmlAmount = (xml: string, element: string): number | null => {
    const match = new RegExp(`<${element}>([^<]{1,32})</${element}>`).exec(xml);
    return match ? parseOutSum(match[1]) : null;
};

/**
 * An XML dateTime, in Moscow time when it names no zone. Null for anything
 * else, including .NET's "no date" (year 1).
 */
const xmlDate = (xml: string, element: string): Date | null => {
    const match = new RegExp(
        `<${element}>\\s*(20\\d\\d-\\d\\d-\\d\\dT\\d\\d:\\d\\d:\\d\\d)(?:\\.\\d+)?(Z|[+-]\\d\\d:\\d\\d)?\\s*</${element}>`,
    ).exec(xml);
    if (!match) return null;
    const date = new Date(`${match[1]}${match[2] ?? "+03:00"}`);
    return Number.isNaN(date.getTime()) ? null : date;
};

/** Reads the OperationStateResponse XML of OpStateExt. */
export function parseOpState(xml: string): OpState {
    const result = xmlCode(xml, "Result");
    if (result === OP_NOT_FOUND) return { kind: "refused" };
    if (result !== 0) return unanswered("Result", result);
    const state = xmlCode(xml, "State");
    if (state === STATE_PAID) {
        const label = /<IncCurrLabel>([^<]{1,64})<\/IncCurrLabel>/.exec(xml);
        return {
            kind: "paid",
            paymentMethod: label ? label[1].trim() : null,
            amounts: [
                xmlAmount(xml, "IncSum"),
                xmlAmount(xml, "OutSum"),
            ].filter((amount): amount is number => amount !== null),
            stateDate: xmlDate(xml, "StateDate"),
        };
    }
    if (state !== null && STATES_REFUSED.has(state)) {
        return { kind: "refused" };
    }
    if (state !== null && STATES_IN_PROGRESS.has(state)) {
        return { kind: "unknown" };
    }
    return unanswered("State", state);
}

/** The code only: the answer itself never gets into the log. */
function unanswered(element: string, code: number | null): OpState {
    return {
        kind: "unanswered",
        reason: code === null ? "unreadable answer" : `${element}.Code ${code}`,
    };
}
