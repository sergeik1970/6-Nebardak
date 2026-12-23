import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ApiError } from "@/services/apiClient";
import CheckoutDialog, {
    canSubmitCheckout,
    checkoutErrorMessage,
    isRecurringUnknown,
    isRobokassaUrl,
    needsRecurringConsent,
    runCheckout,
} from "./CheckoutDialog";
import { FALLBACK_PRODUCTS } from "./products";

const [subscription, designer] = FALLBACK_PRODUCTS;
const PAY_URL = "https://auth.robokassa.ru/Merchant/Index.aspx?MerchantLogin=shop&InvId=1000";
const noop = () => undefined;

const render = (props: Partial<React.ComponentProps<typeof CheckoutDialog>> = {}) =>
    renderToStaticMarkup(
        <CheckoutDialog
            product={subscription}
            recurringAvailable={false}
            open
            onClose={noop}
            {...props}
        />,
    );

describe("checkout rules", () => {
    it("asks for auto-debit consent only for the subscription with recurring on", () => {
        expect(needsRecurringConsent(subscription, true)).toBe(true);
        expect(needsRecurringConsent(subscription, false)).toBe(false);
        expect(needsRecurringConsent(designer, true)).toBe(false);
    });

    it("needs the offer, and the auto-debit consent when it is asked", () => {
        expect(canSubmitCheckout({ offer: false, recurring: true, recurringRequired: false })).toBe(
            false,
        );
        expect(canSubmitCheckout({ offer: true, recurring: false, recurringRequired: false })).toBe(
            true,
        );
        expect(canSubmitCheckout({ offer: true, recurring: false, recurringRequired: true })).toBe(
            false,
        );
        expect(canSubmitCheckout({ offer: true, recurring: true, recurringRequired: true })).toBe(
            true,
        );
    });

    it("trusts only Robokassa's payment page", () => {
        expect(isRobokassaUrl(PAY_URL)).toBe(true);
        expect(isRobokassaUrl("https://auth.robokassa.ru.evil.example/pay")).toBe(false);
        expect(isRobokassaUrl("http://auth.robokassa.ru/Merchant/Index.aspx")).toBe(false);
        expect(isRobokassaUrl("javascript:alert(1)")).toBe(false);
        expect(isRobokassaUrl(undefined)).toBe(false);
    });

    it("explains a failure in Russian", () => {
        expect(checkoutErrorMessage(new ApiError(401, "Unauthorized"))).toBe(
            "Войдите в аккаунт, чтобы оформить покупку.",
        );
        expect(checkoutErrorMessage(new ApiError(400, "Примите условия оферты"))).toBe(
            "Примите условия оферты",
        );
        expect(checkoutErrorMessage(new TypeError("boom"))).toBe(
            "Не удалось перейти к оплате. Попробуйте ещё раз.",
        );
    });
});

describe("runCheckout", () => {
    it("sends the subscription with its auto-debit consent and leaves for Robokassa", async () => {
        const start = vi.fn().mockResolvedValue({ url: PAY_URL, invId: 1000 });
        const navigate = vi.fn();

        await runCheckout(
            {
                product: subscription,
                projectId: "p-1",
                recurringAvailable: true,
                recurringConsent: true,
            },
            { start, navigate },
        );

        expect(start).toHaveBeenCalledWith({
            product: "subscription_month",
            projectId: "p-1",
            offerConsent: true,
            recurringConsent: true,
        });
        expect(navigate).toHaveBeenCalledWith(PAY_URL);
    });

    it("sends no auto-debit field when it was not asked", async () => {
        const start = vi.fn().mockResolvedValue({ url: PAY_URL, invId: 1001 });

        await runCheckout(
            { product: designer, recurringAvailable: true, recurringConsent: false },
            { start, navigate: vi.fn() },
        );
        await runCheckout(
            { product: subscription, recurringAvailable: false, recurringConsent: false },
            { start, navigate: vi.fn() },
        );

        expect(start.mock.calls[0][0]).toEqual({ product: "designer_service", offerConsent: true });
        expect(start.mock.calls[1][0]).toEqual({
            product: "subscription_month",
            offerConsent: true,
        });
    });

    it("stays on the page with a readable error when the API refuses", async () => {
        const navigate = vi.fn();
        const start = vi.fn().mockRejectedValue(new ApiError(401, "Unauthorized"));

        await expect(
            runCheckout(
                { product: designer, recurringAvailable: false, recurringConsent: false },
                { start, navigate },
            ),
        ).rejects.toThrow("Войдите в аккаунт, чтобы оформить покупку.");
        expect(navigate).not.toHaveBeenCalled();
    });

    it("does not follow a payment link to anywhere but Robokassa", async () => {
        const navigate = vi.fn();
        const start = vi.fn().mockResolvedValue({ url: "https://evil.example/pay", invId: 1 });

        await expect(
            runCheckout(
                { product: designer, recurringAvailable: false, recurringConsent: false },
                { start, navigate },
            ),
        ).rejects.toThrow("Не удалось перейти к оплате. Попробуйте ещё раз.");
        expect(navigate).not.toHaveBeenCalled();
    });
});

describe("CheckoutDialog", () => {
    it("offers the subscription with the offer link and the auto-debit consent", () => {
        const markup = render({ recurringAvailable: true });

        expect(markup).toContain("Подписка «Своя комната»");
        expect(markup).toContain("500\u00a0₽/мес");
        expect(markup).toContain("Принимаю условия оферты");
        expect(markup).toMatch(/<a [^>]*target="_blank"[^>]*href="\/offer"/);
        expect(markup).toContain(
            "Согласен на ежемесячное автосписание 500\u00a0₽, отменить можно в личном кабинете",
        );
        // Nothing is accepted in advance, so payment waits for the ticks.
        expect(markup).not.toMatch(/<input[^>]*checked/);
        expect(markup).toMatch(/<button[^>]*type="submit"[^>]*disabled/);
    });

    it("sells a month without auto-debit while recurring is unavailable", () => {
        const markup = render({ recurringAvailable: false });

        expect(markup).not.toContain("автосписание 500");
        expect(markup).toContain("Доступ на месяц без автосписания");
        expect(markup.match(/type="checkbox"/g)).toHaveLength(1);
    });

    it("waits for the subscription's terms before offering any or taking payment", () => {
        const markup = render({ recurringAvailable: null });

        expect(markup).toContain("Проверяем условия подписки…");
        expect(markup).not.toContain("Доступ на месяц без автосписания");
        expect(markup).not.toContain("автосписание 500");
        expect(markup).toMatch(/<button[^>]*type="submit"[^>]*disabled/);
        expect(isRecurringUnknown(subscription, null)).toBe(true);
        expect(isRecurringUnknown(designer, null)).toBe(false);
        expect(needsRecurringConsent(subscription, null)).toBe(false);
    });

    it("says where the month goes when a running subscription is extended", () => {
        const plain = render({ extending: true });

        expect(plain).toContain("Месяц добавится к текущей дате окончания подписки.");
        expect(plain).not.toContain("автопродление");
        expect(plain).toContain("Доступ на месяц без автосписания");
        // The subscriber already has the room: no pitch to build one.
        expect(plain).not.toContain("Постройте в планировщике свою комнату");

        // The server takes no payment without the consent, so auto-renewal comes with it.
        const renewing = render({ extending: true, recurringAvailable: true });
        expect(renewing).toContain("После оплаты включится автопродление.");
        expect(renewing).toContain("Согласен на ежемесячное автосписание");

        // Until the terms are known, nothing is said about auto-renewal.
        expect(render({ extending: true, recurringAvailable: null })).not.toContain(
            "автопродление",
        );
        expect(render()).not.toContain("Месяц добавится");
    });

    it("asks only for the offer for the professional refinement", () => {
        const markup = render({ product: designer, recurringAvailable: true });

        expect(markup).toContain("Доработка плана профессионалом");
        expect(markup).toContain("Оплатить 3000\u00a0₽");
        expect(markup.match(/type="checkbox"/g)).toHaveLength(1);
        expect(markup).not.toContain("автосписани");
    });
});
