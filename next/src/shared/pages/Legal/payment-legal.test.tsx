import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CURRENT_CONSENT_VERSION } from "@/shared/legal/consent";

vi.mock("@/contexts/AuthContext", () => ({
    useAuth: () => ({ user: null, isAuthenticated: false, logout: vi.fn() }),
}));

import Footer from "@/shared/components/Footer";
import PrivacyPolicy from "./PrivacyPolicy";
import PublicOffer from "./PublicOffer";
import RefundTerms from "./RefundTerms";

const textOf = (html: string) =>
    html
        .replace(/<[^>]+>/g, " ")
        .replace(/&quot;/g, '"')
        .replace(/&#x27;/g, "'")
        .replace(/\s+/g, " ")
        .trim();

describe("public offer", () => {
    const markup = renderToStaticMarkup(<PublicOffer />);
    const text = textOf(markup);

    it("is marked as a draft", () => {
        expect(markup).toMatch(/role="note">Черновик\./);
    });

    it("states both prices", () => {
        expect(text).toContain("Стоимость подписки — 500 рублей за один календарный месяц.");
        expect(text).toContain("Стоимость услуги — 3000 рублей, оплачивается один раз.");
    });

    it("explains auto-renewal, its cancellation and what stays after it", () => {
        expect(text).toContain("Согласен на ежемесячное автосписание");
        expect(text).toContain("Отменить автопродление");
        expect(text).toContain("доступ сохраняется до конца уже оплаченного периода");
        expect(text).toContain("автопродление отключается");
        expect(markup).toContain('href="/account"');
    });

    it("names the ООО as the seller with company details still to fill in", () => {
        // The ООО's details, not an individual's INN; unfilled values keep
        // the placeholder banner on.
        expect(text).not.toContain("440122104148");
        for (const label of ["ИНН [ИНН ООО", "КПП [КПП]", "ОГРН [ОГРН", "Юридический адрес: ["]) {
            expect(text).toContain(label);
        }
        expect(text).toContain("[срок связи");
        expect(markup).toContain("Реквизиты в квадратных скобках ещё не заполнены");
    });

    it("names Robokassa and links the refund terms and the policy", () => {
        expect(text).toContain("ООО «Робокасса»");
        expect(markup).toContain('href="/refund"');
        expect(markup).toContain('href="/privacy"');
        expect(markup).toContain('href="/pricing"');
    });
});

describe("refund terms", () => {
    const markup = renderToStaticMarkup(<RefundTerms />);
    const text = textOf(markup);

    it("is a draft that belongs to the offer", () => {
        expect(markup).toMatch(/role="note">Черновик\./);
        expect(markup).toContain('href="/offer"');
    });

    it("covers the subscription and the one-off service", () => {
        expect(text).toContain("Подписка «Своя комната» (500 ₽ в месяц)");
        expect(text).toContain("Доработка плана профессионалом (3000 ₽)");
        expect(text).toContain("Пока специалист не начал работу, возвращаем всю сумму.");
        expect(text).toContain("contact@stylefinder.online");
    });
});

describe("privacy policy and payments", () => {
    const text = textOf(renderToStaticMarkup(<PrivacyPolicy />));

    it("adds the payment purpose to section 4", () => {
        expect(text).toContain("4.8. Оплата, подписка и доработка плана");
        expect(text).toContain("телефон или ник в Telegram");
        expect(text).not.toContain("Мы не обрабатываем телефон");
    });

    it("names Robokassa among the recipients in section 6", () => {
        const recipients = text.slice(
            text.indexOf("6. Кому передаются данные"),
            text.indexOf("7. Как мы защищаем данные"),
        );
        expect(recipients).toContain("ООО «Робокасса»");
    });

    it("leaves the consent edition alone for the lawyer to decide", () => {
        expect(CURRENT_CONSENT_VERSION).toBe("2026-11-01.1");
    });
});

describe("footer", () => {
    it("links the prices, the offer and the refund terms on every page", () => {
        const markup = renderToStaticMarkup(<Footer />);

        for (const [href, label] of [
            ["/pricing", "Тарифы"],
            ["/offer", "Публичная оферта"],
            ["/refund", "Условия возврата"],
        ]) {
            expect(markup).toContain(`<a href="${href}">${label}</a>`);
        }
    });
});
