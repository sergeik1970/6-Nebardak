import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { SubscriptionStatus } from "@/shared/lib/payments/api";
import { SubscriptionSectionView, describeSubscription } from "./SubscriptionSection";

const noop = () => undefined;
const UNTIL = "2027-01-10T09:00:00.000Z";

const status = (patch: Partial<SubscriptionStatus> = {}): SubscriptionStatus => ({
    active: true,
    activeUntil: UNTIL,
    autoRenew: true,
    cancelled: false,
    recurringAvailable: true,
    ...patch,
});

const textOf = (html: string) =>
    html
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim();

const render = (props: Partial<React.ComponentProps<typeof SubscriptionSectionView>> = {}) =>
    renderToStaticMarkup(
        <SubscriptionSectionView
            cancelling={false}
            confirmOpen={false}
            feedback={null}
            load={{ kind: "ready", status: status() }}
            onAskCancel={noop}
            onConfirmCancel={noop}
            onDismiss={noop}
            {...props}
        />,
    );

describe("account subscription summary", () => {
    it("offers to cancel a renewing subscription", () => {
        expect(describeSubscription(status())).toEqual({
            title: "Подписка «Своя комната» активна до 10 января 2027 г.",
            details: "Автопродление включено: 500 ₽ спишутся в конце оплаченного месяца.",
            cancel: "auto-renew",
        });
    });

    it("offers to cancel a month paid without auto-renewal", () => {
        const summary = describeSubscription(status({ autoRenew: false }));

        expect(summary.cancel).toBe("subscription");
        expect(summary.details).toBe(
            "Автопродление выключено. Доступ сохранится до 10 января 2027 г. Продлить подписку можно новой оплатой.",
        );
    });

    it("promises no charge while the server has auto-debit switched off", () => {
        expect(describeSubscription(status({ recurringAvailable: false }))).toEqual({
            title: "Подписка «Своя комната» активна до 10 января 2027 г.",
            details:
                "Автосписания сейчас отключены, деньги сами не спишутся. Доступ сохранится до 10 января 2027 г. Продлить подписку можно новой оплатой.",
            cancel: "auto-renew",
        });
    });

    it("keeps a cancelled subscription until its end and offers nothing more to cancel", () => {
        expect(describeSubscription(status({ autoRenew: false, cancelled: true }))).toEqual({
            title: "Подписка «Своя комната» отменена и действует до 10 января 2027 г.",
            details:
                "Новых списаний не будет, проекты сохранятся. Если передумаете, продлите подписку новой оплатой.",
            cancel: null,
        });
    });

    it("tells when a subscription ended and when there was none", () => {
        expect(describeSubscription(status({ active: false, autoRenew: false })).details).toMatch(
            /^Подписка «Своя комната» закончилась 10 января 2027 г\. Проекты сохранены/,
        );
        expect(
            describeSubscription(status({ active: false, activeUntil: null, autoRenew: false })),
        ).toMatchObject({ title: "Подписки нет", cancel: null });
    });
});

describe("account subscription block", () => {
    it("shows the end date, the auto-renewal state and the cancel button", () => {
        const text = textOf(render());

        expect(text).toContain("Подписка «Своя комната» активна до 10 января 2027 г.");
        expect(text).toContain("Автопродление включено");
        expect(text).toContain("Отменить автопродление");
        expect(render()).not.toContain('href="/pricing"');
    });

    it("links the prices for an early extension once auto-renewal is off", () => {
        const markup = render({ load: { kind: "ready", status: status({ autoRenew: false }) } });

        expect(textOf(markup)).toContain("Продлить подписку можно новой оплатой.");
        expect(markup).toMatch(/<a [^>]*href="\/pricing"[^>]*>Тарифы<\/a>/);
        expect(markup).not.toContain("Отменить автопродление");
    });

    it("cancels a paid month: access stays, no refund, and where to ask for one", () => {
        const load = { kind: "ready" as const, status: status({ autoRenew: false }) };
        const markup = render({ load, confirmOpen: true });

        expect(markup.match(/>Отменить подписку</g)).toHaveLength(2); // the block and the dialog
        expect(textOf(markup)).toContain("Отменить подписку?");
        expect(textOf(markup)).toContain(
            "Подписка будет действовать до 10 января 2027 г. Проекты сохранятся и после этой даты. Новых списаний не будет.",
        );
        expect(textOf(markup)).toContain(
            "Сама по себе отмена не возвращает уже оплаченные деньги.",
        );
        expect(markup).toMatch(/<a [^>]*href="\/refund"[^>]*>условиях возврата<\/a>/);
    });

    it("shows a cancelled subscription without a cancel button", () => {
        const markup = render({
            load: { kind: "ready", status: status({ autoRenew: false, cancelled: true }) },
        });

        expect(textOf(markup)).toContain("Подписка «Своя комната» отменена и действует до");
        expect(markup).not.toMatch(/<button[^>]*>Отменить/);
        expect(markup).toMatch(/<a [^>]*href="\/pricing"[^>]*>Тарифы<\/a>/);
    });

    it("offers both the extension and the cancellation while auto-debit is switched off", () => {
        const markup = render({
            load: { kind: "ready", status: status({ recurringAvailable: false }) },
        });

        expect(textOf(markup)).not.toContain("спишутся в конце");
        expect(markup).toMatch(/<a [^>]*href="\/pricing"[^>]*>Тарифы<\/a>/);
        expect(markup.match(/Отменить автопродление/g)).toHaveLength(3); // the block's button too
    });

    it("asks for confirmation and says access stays until the end date", () => {
        const markup = render({ confirmOpen: true });

        expect(textOf(markup)).toContain("Отменить автопродление?");
        expect(textOf(markup)).toContain(
            "Подписка будет действовать до 10 января 2027 г. Проекты сохранятся и после этой даты. Новых списаний не будет.",
        );
        expect(textOf(markup)).toContain("Оставить");
    });

    it("links the prices when there is no subscription", () => {
        const markup = render({
            load: {
                kind: "ready",
                status: status({ active: false, activeUntil: null, autoRenew: false }),
            },
        });

        expect(markup).toContain('href="/pricing"');
        expect(markup).not.toContain("Отменить");
    });

    it("reports loading and errors", () => {
        expect(textOf(render({ load: { kind: "loading" } }))).toContain("Загружаем подписку…");
        expect(render({ load: { kind: "error", message: "Нет соединения." } })).toContain(
            'role="alert">Нет соединения.',
        );
    });
});
