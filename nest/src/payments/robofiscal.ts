import { ReceiptConfig, RobokassaHash } from "../config/payments.config";
import { formatOutSum, hashHex } from "./robokassa";
import { RobokassaResponse } from "./robokassa-transport";

/**
 * Robokassa's receipt service (docs.robokassa.ru: second-receipt). An order
 * paid before the work is done gets two receipts: the prepayment, printed with
 * the payment itself, and this closing one when the result is handed over.
 * Pure functions: no I/O, no configuration reads.
 */

export const ROBOFISCAL_ATTACH_PATH = "/RoboFiscal/Receipt/Attach";
export const ROBOFISCAL_STATUS_PATH = "/RoboFiscal/Receipt/Status";

/** payments[].type: money received earlier is set off. */
const PAID_IN_ADVANCE = 2;

const base64 = (value: string): string =>
    Buffer.from(value, "utf8").toString("base64").replace(/=+$/, "");

/**
 * JSON whose base64 has neither "+" nor "/": Robokassa's documentation does
 * not name the alphabet and its SDKs differ, but without these two characters
 * the standard and the URL-safe one give the same string. They come only from
 * bytes above 0x7e and from ">", "?" and "~".
 */
const plainJson = (value: object): string =>
    JSON.stringify(value).replace(
        /[>?~\u007f-\uffff]/g,
        (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
    );

/** base64(JSON) + "." + base64(hex of hash(base64(JSON) + Password#1)). */
function signedToken(
    algorithm: RobokassaHash,
    password1: string,
    payload: object,
): string {
    const body = base64(plainJson(payload));
    return `${body}.${base64(hashHex(algorithm, body + password1))}`;
}

export interface FinalReceiptInput {
    algorithm: RobokassaHash;
    merchantLogin: string;
    password1: string;
    /** The receipt's own number, never used by an invoice. */
    receiptId: string;
    /** The prepaid invoice. */
    invId: string;
    siteUrl: string;
    email: string;
    name: string;
    kopecks: number;
    config: ReceiptConfig;
}

/** The body of POST Attach. */
export function buildFinalReceipt(input: FinalReceiptInput): string {
    const sum = Number(formatOutSum(input.kopecks));
    return signedToken(input.algorithm, input.password1, {
        merchantId: input.merchantLogin,
        id: input.receiptId,
        originId: input.invId,
        operation: "sell",
        ...(input.config.sno ? { sno: input.config.sno } : {}),
        url: input.siteUrl,
        total: sum,
        items: [
            {
                name: input.name.slice(0, 128),
                quantity: 1,
                sum,
                payment_method: "full_payment",
                payment_object: "service",
                tax: input.config.tax,
            },
        ],
        client: { email: input.email },
        payments: [{ type: PAID_IN_ADVANCE, sum }],
    });
}

/** The body of POST Status. */
export function buildReceiptQuestion(input: {
    algorithm: RobokassaHash;
    merchantLogin: string;
    password1: string;
    receiptId: string;
}): string {
    return signedToken(input.algorithm, input.password1, {
        merchantId: input.merchantLogin,
        id: input.receiptId,
    });
}

/**
 * What an answer says of the receipt: "sent" (accepted, being registered),
 * "done" (registered), "refused" or "unknown" (it may exist or not). The
 * reason is a code fit for the log and the owner's list.
 */
export type ReceiptAnswer =
    | { state: "sent" | "done" }
    | { state: "refused" | "unknown"; reason: string };

const unknown = (reason: string): ReceiptAnswer => ({
    state: "unknown",
    reason,
});
const refused = (reason: string): ReceiptAnswer => ({
    state: "refused",
    reason,
});

function readJson(body: string): Record<string, unknown> | null {
    try {
        const value: unknown = JSON.parse(body);
        return value !== null && typeof value === "object"
            ? (value as Record<string, unknown>)
            : null;
    } catch {
        return null;
    }
}

/** Codes come as strings, numbers are accepted too. */
const readCode = (value: unknown): string | null =>
    /^\d{1,6}$/.test(String(value)) ? String(value) : null;

/** 3: the registration failed, 1000: a request error, 1001: a bad signature. */
const ATTACH_REFUSED = new Set(["3", "1000", "1001"]);

export function parseAttachAnswer({
    status,
    body,
}: RobokassaResponse): ReceiptAnswer {
    const code = readCode(readJson(body)?.ResultCode);
    if (code && ATTACH_REFUSED.has(code)) return refused(`Attach ${code}`);
    if (status !== 200) return unknown(`HTTP ${status}`);
    if (code === "0" || code === "1") return { state: "sent" };
    if (code === "2") return { state: "done" };
    return unknown(code ? `Attach ${code}` : "unreadable answer");
}

/** Statuses[].Code by its number in the documentation. */
const STATUS_NAMES = ["None", "Wait", "Done", "Fail", "NotProvided"];

export function parseStatusAnswer({
    status,
    body,
}: RobokassaResponse): ReceiptAnswer {
    if (status !== 200) return unknown(`HTTP ${status}`);
    const answer = readJson(body);
    const code = readCode(answer?.Code);
    if (!answer || code === null) return unknown("unreadable answer");
    if (code !== "0") return unknown(`Status ${code}`);
    const entries: unknown[] = Array.isArray(answer.Statuses)
        ? answer.Statuses
        : [];
    const names = entries.map((entry) => {
        const value = String((entry as { Code?: unknown } | null)?.Code);
        return STATUS_NAMES[Number(value)] ?? value;
    });
    if (names.includes("Done")) return { state: "done" };
    if (names.includes("Wait")) return { state: "sent" };
    for (const name of ["Fail", "NotProvided"]) {
        if (names.includes(name)) return refused(name);
    }
    return unknown("no status");
}
