import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/services/apiClient";
import type { PaymentOrder } from "@/shared/lib/payments/api";
import {
    canExtendSubscription,
    formatRuDate,
    isPlausibleContact,
    orderErrorMessage,
    paymentsAvailable,
    pollOrder,
    readInvId,
    toDesignerRequest,
    validateDesignerForm,
    type DesignerFormValues,
} from "./payment-flow";

const order = (status: PaymentOrder["status"]): PaymentOrder => ({
    invId: 1001,
    product: "designer_service",
    status,
    amountRub: 3000,
    paidAt: status === "paid" ? "2026-12-10T09:00:00.000Z" : null,
    needsDesignerForm: status === "paid",
});

const form = (patch: Partial<DesignerFormValues> = {}): DesignerFormValues => ({
    priceSegment: "middle",
    contactName: "Анна",
    contact: "+7 900 123-45-67",
    contactTime: "",
    comment: "",
    ...patch,
});

describe("payments switch", () => {
    it("is off by default, so CI and production keep today's behaviour", () => {
        expect(paymentsAvailable).toBe(false);
    });
});

describe("order number from Robokassa's return URL", () => {
    it("reads InvId and ignores the signature and the rest", () => {
        expect(readInvId({ InvId: "1000", OutSum: "500.00", SignatureValue: "ab" })).toBe(1000);
        expect(readInvId({ invId: "1001" })).toBe(1001);
        expect(readInvId({ InvId: ["1002", "1003"] })).toBe(1002);
    });

    it("rejects anything but a positive integer", () => {
        for (const value of ["", "0", "-1", "1.5", "1e3", "abc", "1000;drop", "9".repeat(16)]) {
            expect(readInvId({ InvId: value }), value).toBeNull();
        }
        expect(readInvId({})).toBeNull();
    });
});

describe("waiting for Robokassa's confirmation", () => {
    it("asks again while the order is pending", async () => {
        const load = vi
            .fn()
            .mockResolvedValueOnce(order("pending"))
            .mockResolvedValueOnce(order("pending"))
            .mockResolvedValueOnce(order("paid"));
        const wait = vi.fn().mockResolvedValue(undefined);

        const result = await pollOrder(1001, { load, wait, intervalMs: 10 });

        expect(result).toEqual({ order: order("paid"), settled: true });
        expect(load).toHaveBeenCalledTimes(3);
        expect(wait).toHaveBeenCalledTimes(2);
        expect(wait).toHaveBeenCalledWith(10, undefined);
    });

    it("gives up after the last attempt and says the order is still pending", async () => {
        const load = vi.fn().mockResolvedValue(order("pending"));
        const result = await pollOrder(1001, { load, wait: async () => undefined, attempts: 4 });

        expect(result.settled).toBe(false);
        expect(load).toHaveBeenCalledTimes(4);
    });

    it("stops at a failed payment without waiting", async () => {
        const wait = vi.fn();
        const result = await pollOrder(1001, { load: async () => order("failed"), wait });

        expect(result).toEqual({ order: order("failed"), settled: true });
        expect(wait).not.toHaveBeenCalled();
    });

    it("does not wait for ever for a silent server", async () => {
        const load = () => new Promise<PaymentOrder>(() => undefined);

        await expect(pollOrder(1001, { load, timeoutMs: 10 })).rejects.toThrow();
    });

    it("passes errors on and explains them in Russian", async () => {
        const failure = new ApiError(404, "Not Found");
        await expect(pollOrder(1001, { load: () => Promise.reject(failure) })).rejects.toBe(
            failure,
        );
        expect(orderErrorMessage(failure)).toMatch(/^Заказ не найден/);
        expect(orderErrorMessage(new ApiError(401, "Unauthorized"))).toBe(
            "Войдите в аккаунт, с которого оплачивали заказ.",
        );
        expect(orderErrorMessage(new Error("boom"))).toMatch(/^Не удалось узнать/);
        // The server's own words for a crash are English and say nothing to a customer.
        expect(orderErrorMessage(new ApiError(500, "Internal server error"))).toMatch(
            /^Не удалось узнать/,
        );
    });
});

describe("early extension", () => {
    const status = {
        active: true,
        activeUntil: "2027-01-10T09:00:00.000Z",
        autoRenew: false,
        cancelled: false,
    };

    it("is offered only while the subscription runs and nothing renews it", () => {
        expect(canExtendSubscription({ ...status, recurringAvailable: false })).toBe(true);
        expect(canExtendSubscription({ ...status, recurringAvailable: true })).toBe(true);
        expect(
            canExtendSubscription({ ...status, autoRenew: true, recurringAvailable: true }),
        ).toBe(false);
        // The server charges nobody while recurring payments are switched off.
        expect(
            canExtendSubscription({ ...status, autoRenew: true, recurringAvailable: false }),
        ).toBe(true);
        expect(canExtendSubscription({ ...status, active: false, recurringAvailable: false })).toBe(
            false,
        );
        expect(canExtendSubscription(null)).toBe(false);
    });
});

describe("dates", () => {
    it("prints a Moscow calendar date and drops broken values", () => {
        expect(formatRuDate("2027-01-09T22:30:00.000Z")).toBe("10 января 2027 г.");
        expect(formatRuDate("not a date")).toBeNull();
        expect(formatRuDate(null)).toBeNull();
    });
});

describe("designer request form", () => {
    it("accepts a phone number or a Telegram username", () => {
        for (const value of ["+7 900 123-45-67", "8 (900) 123 45 67", "@anna_k", "t.me/anna_k"]) {
            expect(isPlausibleContact(value), value).toBe(true);
        }
        for (const value of ["123", "@ab", "anna@example", "позвоните мне"]) {
            expect(isPlausibleContact(value), value).toBe(false);
        }
    });

    it("needs a segment, a name and a contact", () => {
        expect(validateDesignerForm(form())).toEqual({});
        expect(
            Object.keys(
                validateDesignerForm(form({ priceSegment: "", contactName: " ", contact: "" })),
            ),
        ).toEqual(["priceSegment", "contactName", "contact"]);
        expect(validateDesignerForm(form({ contact: "123" })).contact).toMatch(/телефон/);
    });

    it("keeps the server's length limits", () => {
        const errors = validateDesignerForm(
            form({
                contactName: "а".repeat(121),
                contactTime: "в".repeat(121),
                comment: "к".repeat(2001),
            }),
        );
        expect(Object.keys(errors)).toEqual(["contactName", "contactTime", "comment"]);
        expect(validateDesignerForm(form({ comment: "к".repeat(2000) }))).toEqual({});
    });

    it("trims the answers and leaves out the empty optional ones", () => {
        expect(
            toDesignerRequest(1001, {
                ...form({ contactName: "  Анна ", contact: " @anna_k ", comment: "  " }),
                priceSegment: "premium",
            }),
        ).toEqual({
            invId: 1001,
            priceSegment: "premium",
            contactName: "Анна",
            contact: "@anna_k",
        });
        expect(
            toDesignerRequest(1001, {
                ...form({ contactTime: " вечером ", comment: " без ковров " }),
                priceSegment: "economy",
            }),
        ).toMatchObject({ contactTime: "вечером", comment: "без ковров" });
    });
});
