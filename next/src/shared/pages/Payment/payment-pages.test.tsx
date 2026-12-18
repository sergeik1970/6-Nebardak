import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { PaymentOrder, SubscriptionStatus } from "@/shared/lib/payments/api";
import { FALLBACK_PRODUCTS } from "@/shared/lib/payments/products";

const router = vi.hoisted(() => ({
    isReady: true,
    pathname: "/payment/success",
    query: {} as Record<string, string>,
    replace: () => Promise.resolve(true),
}));

vi.mock("next/router", () => ({ useRouter: () => router }));
vi.mock("@/contexts/AuthContext", () => ({
    useAuth: () => ({ user: null, isLoading: false, isAuthenticated: false, logout: vi.fn() }),
}));
vi.mock("@/contexts/AuthModalContext", () => ({
    useAuthModal: () => ({ openAuthModal: vi.fn() }),
}));

import DesignerRequestForm from "./DesignerRequestForm";
import PaymentFail, { PaymentFailView } from "./PaymentFail";
import PaymentSuccess, { PaymentSuccessView, type SuccessState } from "./PaymentSuccess";
import Pricing, { PricingView } from "./Pricing";

const noop = () => undefined;

/** Visible text with tags dropped and entities a test needs decoded. */
const textOf = (html: string) =>
    html
        .replace(/<[^>]+>/g, " ")
        .replace(/&quot;/g, '"')
        .replace(/&#x27;/g, "'")
        .replace(/&amp;/g, "&")
        .replace(/\s+/g, " ")
        .trim();

const order = (patch: Partial<PaymentOrder> = {}): PaymentOrder => ({
    invId: 1042,
    product: "subscription_month",
    status: "paid",
    amountRub: 500,
    paidAt: "2026-12-10T09:00:00.000Z",
    needsDesignerForm: false,
    ...patch,
});

const success = (state: SuccessState, designerFormSent = false) =>
    renderToStaticMarkup(
        <PaymentSuccessView
            defaultName="Анна"
            designerFormSent={designerFormSent}
            onDesignerFormSent={noop}
            onRetry={noop}
            onSignIn={noop}
            state={state}
        />,
    );

describe("payment success page", () => {
    it("works with payments switched off and points to the prices", () => {
        const markup = renderToStaticMarkup(<PaymentSuccess />);

        expect(textOf(markup)).toContain("Оплата заказа");
        expect(textOf(markup)).toContain("Оплата на сайте скоро откроется.");
        expect(markup).toContain('href="/pricing"');
    });

    it("shows the subscription end date and reloads into the planner", () => {
        const markup = success({
            kind: "done",
            order: order(),
            activeUntil: "2027-01-10T09:00:00.000Z",
        });

        expect(textOf(markup)).toContain(
            "Оплата прошла. Подписка «Своя комната» активна до 10 января 2027 г.",
        );
        expect(markup).toMatch(/<a class="[^"]*" href="\/planner">Перейти в планировщик<\/a>/);
        expect(markup).toContain('href="/account"');
    });

    it("asks for the designer brief right after paying for the refinement", () => {
        const markup = success({
            kind: "done",
            order: order({ product: "designer_service", amountRub: 3000, needsDesignerForm: true }),
            activeUntil: null,
        });

        expect(textOf(markup)).toContain("Заказ №1042: доработка плана профессионалом.");
        expect(markup).toContain('name="priceSegment"');
        expect(markup).toContain('value="Анна"');
    });

    it("thanks for the brief once it is sent, or when it was sent before", () => {
        const designer = order({ product: "designer_service", needsDesignerForm: true });
        expect(
            textOf(success({ kind: "done", order: designer, activeUntil: null }, true)),
        ).toContain("Заявка отправлена.");
        expect(
            textOf(
                success({
                    kind: "done",
                    order: { ...designer, needsDesignerForm: false },
                    activeUntil: null,
                }),
            ),
        ).toContain("Заявка по заказу №1042 уже у нас.");
    });

    it("never claims success for an unpaid order", () => {
        for (const status of ["failed", "cancelled"] as const) {
            const markup = success({ kind: "done", order: order({ status }), activeUntil: null });
            expect(textOf(markup)).toContain("Оплата не прошла, деньги не списаны.");
            expect(markup).not.toContain("активна");
        }
    });

    it("covers waiting, errors, a missing number and a signed-out visitor", () => {
        expect(textOf(success({ kind: "checking" }))).toBe("Проверяем оплату…");
        expect(textOf(success({ kind: "pending" }))).toContain("Проверить ещё раз");
        expect(textOf(success({ kind: "error", message: "Заказ не найден." }))).toContain(
            "Заказ не найден. Попробовать ещё раз",
        );
        expect(textOf(success({ kind: "missing" }))).toContain("В ссылке нет номера заказа.");
        expect(textOf(success({ kind: "signin" }))).toContain("Войти");
    });
});

describe("payment fail page", () => {
    it("explains the failure and offers another try", () => {
        router.query = { InvId: "1042" };
        const markup = renderToStaticMarkup(<PaymentFail />);

        expect(textOf(markup)).toContain("Оплата не завершена");
        expect(textOf(markup)).toContain("Оплата не прошла, деньги не списаны.");
        expect(textOf(markup)).toContain("укажите номер заказа 1042");
        expect(markup).toContain('href="/pricing"');
        router.query = {};
    });

    it("links to the order when the payment went through after all", () => {
        const markup = renderToStaticMarkup(<PaymentFailView invId={1042} paidAfterAll />);

        expect(textOf(markup)).toContain("Похоже, оплата всё-таки прошла.");
        expect(markup).toContain('href="/payment/success?InvId=1042"');
    });
});

describe("pricing page", () => {
    const view = (enabled: boolean, subscription: SubscriptionStatus | null = null) =>
        renderToStaticMarkup(
            <PricingView
                enabled={enabled}
                onBuy={noop}
                products={FALLBACK_PRODUCTS}
                subscription={subscription}
            />,
        );

    it("shows the prices and says payment opens soon while it is off", () => {
        const markup = renderToStaticMarkup(<Pricing />);
        const text = textOf(markup);

        expect(text).toContain("Учебная комната Бесплатно");
        expect(text).toContain("Своя комната 500 ₽ в месяц");
        expect(text).toContain("Доработка плана профессионалом 3000 ₽ разово");
        expect(text.match(/Оплата на сайте скоро откроется\./g)).toHaveLength(2);
        expect(markup).not.toContain("Оформить подписку");
        expect(markup).toContain('href="/offer"');
        expect(markup).toContain('href="/refund"');
        // Nothing is locked yet, and no renewal is promised.
        expect(text).toContain("Сейчас все возможности планировщика бесплатны");
        expect(text).not.toContain("Планировщик бесплатен на учебной комнате");
        expect(text).not.toContain("продлен");
    });

    it("describes renewal the way checkout will sell it", () => {
        const status = (recurringAvailable: boolean): SubscriptionStatus => ({
            active: false,
            activeUntil: null,
            autoRenew: false,
            recurringAvailable,
        });

        expect(textOf(view(true, status(false)))).toContain("Доступ на месяц без автосписания");
        expect(textOf(view(true, status(false)))).not.toContain("автопродление");
        expect(textOf(view(true, status(true)))).toContain(
            "Подписка продлевается автоматически каждый месяц. Отменить автопродление",
        );
        expect(textOf(view(true))).toContain("Как продлевается подписка, покажем при оформлении.");
    });

    it("offers both purchases once payments are on", () => {
        const text = textOf(view(true));

        expect(text).toContain("Оформить подписку");
        expect(text).toContain("Заказать доработку");
        expect(text).not.toContain("скоро откроется");
    });

    it("does not sell the subscription again while it runs", () => {
        const text = textOf(
            view(true, {
                active: true,
                activeUntil: "2027-01-10T09:00:00.000Z",
                autoRenew: true,
                recurringAvailable: true,
            }),
        );

        expect(text).toContain("Подписка активна до 10 января 2027 г.");
        expect(text).not.toContain("Оформить подписку");
        expect(text).toContain("Заказать доработку");
    });

    it("uses the prices the server returned", () => {
        const text = textOf(
            renderToStaticMarkup(
                <PricingView
                    enabled
                    onBuy={noop}
                    products={[
                        {
                            id: "subscription_month",
                            title: "Своя комната",
                            priceRub: 590,
                            period: "month",
                        },
                        {
                            id: "designer_service",
                            title: "Доработка плана профессионалом",
                            priceRub: 3500,
                        },
                    ]}
                    subscription={null}
                />,
            ),
        );

        expect(text).toContain("590 ₽ в месяц");
        expect(text).toContain("3500 ₽ разово");
    });
});

describe("designer request form", () => {
    it("asks for the segment, a name, a contact, a time and a comment", () => {
        const markup = renderToStaticMarkup(<DesignerRequestForm invId={1042} onSent={noop} />);
        const text = textOf(markup);

        expect(markup.match(/type="radio"/g)).toHaveLength(3);
        for (const label of ["Эконом", "Средний", "Премиум"]) expect(text).toContain(label);
        expect(text).toContain("Как к вам обращаться");
        expect(text).toContain("Телефон или Telegram");
        expect(text).toContain("Когда удобно связаться (необязательно)");
        expect(text).toContain("Комментарий (необязательно)");
        expect(markup).toContain('maxLength="2000"');
        expect(markup).toContain('href="/privacy"');
    });
});
