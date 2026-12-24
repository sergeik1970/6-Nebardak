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
// The pages as people see them; payments-on.test.tsx covers the first render.
vi.mock("@/shared/hooks/useHydrated", () => ({ useHydrated: () => true }));
vi.mock("@/contexts/AuthContext", () => ({
    useAuth: () => ({ user: null, isLoading: false, isAuthenticated: false, logout: vi.fn() }),
}));
vi.mock("@/contexts/AuthModalContext", () => ({
    useAuthModal: () => ({ openAuthModal: vi.fn() }),
}));

import ResultPanel from "../DrawRoom/ResultPanel";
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

type ButtonElement = React.ReactElement<{ children: React.ReactNode; onClick: () => void }>;

/** Finds a button in a rendered tree without a DOM. */
const buttonNamed = (node: React.ReactNode, name: string): ButtonElement => {
    const search = (current: React.ReactNode): ButtonElement | null => {
        for (const child of React.Children.toArray(current)) {
            if (!React.isValidElement<{ children?: React.ReactNode }>(child)) continue;
            if (child.type === "button" && child.props.children === name) {
                return child as ButtonElement;
            }
            const found = search(child.props.children);
            if (found) return found;
        }
        return null;
    };
    const button = search(node);
    if (!button) throw new Error(`No button «${name}»`);
    return button;
};

const success = (
    state: SuccessState,
    designerFormSent = false,
    invId: number | null = state.kind === "done" ? state.order.invId : null,
) =>
    renderToStaticMarkup(
        <PaymentSuccessView
            defaultName="Анна"
            designerFormSent={designerFormSent}
            invId={invId}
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
        expect(textOf(success({ kind: "error", message: "Заказ не найден." }))).toMatch(
            /^Заказ не найден\. .* Проверить ещё раз$/,
        );
        expect(textOf(success({ kind: "missing" }))).toContain("В ссылке нет номера заказа.");
        expect(textOf(success({ kind: "signin" }))).toContain("Войти");
    });

    it("tells people not to pay twice until the payment's outcome is known", () => {
        const states: SuccessState[] = [
            { kind: "signin" },
            { kind: "checking" },
            { kind: "pending" },
            { kind: "error", message: "Не удалось узнать состояние оплаты." },
        ];
        for (const state of states) {
            const markup = success(state, false, 1042);
            const text = textOf(markup);

            expect(text, state.kind).toContain("Не платите ещё раз: деньги не пропадут.");
            expect(text, state.kind).toContain(
                "Если в течение часа доступ не откроется или заказ не подтвердится, напишите на contact@stylefinder.online и укажите номер заказа 1042.",
            );
            expect(markup, state.kind).toContain('href="mailto:contact@stylefinder.online"');
            // Nothing on the page invites to pay for the same order again.
            expect(markup, state.kind).not.toContain('href="/pricing"');
            expect(text, state.kind).not.toContain("Попробовать ещё раз");
        }
    });

    it("drops the warning once the outcome is known", () => {
        for (const status of ["paid", "failed", "cancelled"] as const) {
            const markup = success({ kind: "done", order: order({ status }), activeUntil: null });
            expect(textOf(markup), status).not.toContain("Не платите ещё раз");
        }
    });

    it("asks for a plan of the client's own room once the designer brief is sent", () => {
        const designer = order({ product: "designer_service", needsDesignerForm: true });
        const sentNow = success({ kind: "done", order: designer, activeUntil: null }, true);
        const sentBefore = success({
            kind: "done",
            order: { ...designer, needsDesignerForm: false },
            activeUntil: null,
        });

        for (const markup of [sentNow, sentBefore]) {
            const text = textOf(markup);
            // Without a subscription only the sample room opens, so any drawing will do.
            expect(text).toContain(
                "Пришлите план вашей комнаты с размерами: чертёж, скан или фото рисунка от руки.",
            );
            expect(text).toContain(
                "Если комната уже построена в планировщике, на вкладке «Итог» нажмите «Скачать PDF».",
            );
            expect(text).toContain(
                "Файл отправьте на contact@stylefinder.online и укажите номер заказа 1042.",
            );
        }
        const subscription = success({ kind: "done", order: order(), activeUntil: null });
        expect(textOf(subscription)).not.toContain("Скачать PDF");
    });

    it("names the plan's download as the planner itself does", () => {
        const panel = renderToStaticMarkup(
            <ResultPanel
                busy={false}
                conflictCount={0}
                furnitureOnly={false}
                onDownload={noop}
                onPrint={noop}
                onToggleFurnitureOnly={noop}
                rooms={[]}
                status=""
                unassigned={[]}
            />,
        );

        expect(panel).toContain('aria-label="Итог"');
        expect(panel).toMatch(/<button[^>]*>Скачать PDF<\/button>/);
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

    it("does not send people to pay again while the order's state is unknown", () => {
        const markup = renderToStaticMarkup(
            <PaymentFailView
                invId={1042}
                paidAfterAll={false}
                unknown={{
                    message: "Не удалось узнать состояние оплаты.",
                    action: "Проверить ещё раз",
                    onAction: noop,
                }}
            />,
        );
        const text = textOf(markup);

        expect(text).toContain("Не удалось узнать состояние оплаты.");
        expect(text).toContain("Не платите ещё раз: деньги не пропадут.");
        expect(text).toContain("contact@stylefinder.online и укажите номер заказа 1042.");
        expect(text).toContain("Проверить ещё раз");
        expect(text).not.toContain("деньги не списаны");
        expect(markup).not.toContain('href="/pricing"');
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
            cancelled: false,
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
                cancelled: false,
                recurringAvailable: true,
            }),
        );

        expect(text).toContain("Подписка активна до 10 января 2027 г.");
        expect(text).not.toContain("Оформить подписку");
        expect(text).not.toContain("Продлить на месяц");
        expect(text).toContain("Заказать доработку");
    });

    it("sells one more month early when nothing renews the subscription by itself", () => {
        const running = (recurringAvailable: boolean, autoRenew = false) =>
            textOf(
                view(true, {
                    active: true,
                    activeUntil: "2027-01-10T09:00:00.000Z",
                    autoRenew,
                    cancelled: false,
                    recurringAvailable,
                }),
            );

        expect(running(false)).toContain("Подписка активна до 10 января 2027 г.");
        expect(running(false)).toContain(
            "Месяц добавится к текущей дате окончания подписки. Продлить на месяц",
        );
        expect(running(false)).not.toContain("Оформить подписку");
        // The server switched auto-debit off: the flag alone renews nothing.
        expect(running(false, true)).toContain(
            "Месяц добавится к текущей дате окончания подписки. Продлить на месяц",
        );
        // Checkout then asks for the auto-debit consent again, so the page says so first.
        expect(running(true)).toContain(
            "Месяц добавится к текущей дате окончания подписки. После оплаты включится автопродление. Продлить на месяц",
        );
    });

    it("opens the subscription's checkout from the early extension", () => {
        const onBuy = vi.fn();
        const tree = PricingView({
            enabled: true,
            onBuy,
            products: FALLBACK_PRODUCTS,
            subscription: {
                active: true,
                activeUntil: "2027-01-10T09:00:00.000Z",
                autoRenew: false,
                cancelled: false,
                recurringAvailable: false,
            },
        });

        buttonNamed(tree, "Продлить на месяц").props.onClick();
        expect(onBuy).toHaveBeenCalledWith("subscription_month");
    });

    it("links the payment service by its Russian name next to the payment terms", () => {
        const markup = view(true);

        expect(markup).toMatch(
            /<a href="https:\/\/robokassa\.com\/" rel="noopener noreferrer" target="_blank">[^<]*«Робокасса»[^<]*<\/a>/,
        );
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
