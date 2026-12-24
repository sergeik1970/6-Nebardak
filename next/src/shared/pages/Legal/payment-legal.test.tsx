import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { CURRENT_CONSENT_VERSION } from "@/shared/legal/consent";
import { hasLegalPlaceholders } from "@/shared/legal/operator";
import { hasPaymentLegalPlaceholders } from "@/shared/legal/payment-terms";

vi.mock("@/contexts/AuthContext", () => ({
    useAuth: () => ({ user: null, isAuthenticated: false, logout: vi.fn() }),
}));

import Footer from "@/shared/components/Footer";
import ConsentText from "./ConsentText";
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

    it("is the final text, with no draft notice", () => {
        expect(text).not.toContain("Черновик");
        expect(markup).not.toContain('role="note"');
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

    it("names the company as the seller, not an individual", () => {
        expect(text).not.toContain("440122104148");
        for (const detail of [
            "ООО «НПП ЮВЕЛИРСОФТ»",
            "ИНН 4401040304",
            "КПП 440101001",
            "ОГРН 1034408638142",
            "Почтовый адрес: 156000, г. Кострома, а/я 20",
            "Юридический адрес: 156011, Костромская область, г. Кострома, ул. Суслова, д. 2а",
        ]) {
            expect(text).toContain(detail);
        }
    });

    it("never treats silence as consent to a new price or edition", () => {
        // Such terms are void for a consumer (ЗоЗПП, art. 16; ГК РФ, art. 310).
        expect(text).toContain("не меняет стоимость подписки с автопродлением без согласия");
        expect(text).toContain("она применяется только с согласия Заказчика");
        expect(text).not.toContain("Если Заказчик не согласен, он может");
        expect(text).not.toContain("вне его контроля");
    });

    it("promises the agreed terms of the one-off service", () => {
        expect(text).toContain("Заказчиком в течение 2 рабочих дней после получения анкеты");
        expect(text).toContain("передаёт результат в течение 5 рабочих дней после того, как");
    });

    it("shows the placeholder banner while any legal detail is missing", () => {
        const banner = "Реквизиты в квадратных скобках ещё не заполнены";
        const missing = hasLegalPlaceholders() || hasPaymentLegalPlaceholders();
        expect(markup.includes(banner)).toBe(missing);
        if (!missing) expect(text).not.toMatch(/\[[а-яё]/i);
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

    it("is a final text that belongs to the offer", () => {
        expect(text).not.toContain("Черновик");
        expect(markup).not.toContain('role="note"');
        expect(markup).toContain('href="/offer"');
    });

    it("returns money within 10 days and works the refund example out from the price", () => {
        expect(text).toContain("вернём деньги в течение 10 дней со дня его получения");
        expect(text).toContain("возвращаем 500 ÷ 30 × 20 = 333,33 ₽");
        expect(text).toContain("Причину отказа указывать не обязательно");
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

    it("names the company that really hosts the server", () => {
        const recipients = text.slice(text.indexOf("6. Кому передаются данные"));
        expect(recipients).toContain(
            "на серверах которого работает сервис, — ООО «Виртуальные инфраструктуры»",
        );
    });

    it("names the same company as the operator", () => {
        expect(text).toContain(
            "Оператор: ООО «НПП ЮВЕЛИРСОФТ», ИНН 4401040304, ОГРН 1034408638142.",
        );
    });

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
        // Robokassa handles the payment as an operator of its own.
        expect(recipients).toContain("как самостоятельный оператор");
    });
});

describe("sign-up consent", () => {
    it("is given to the company, in an edition newer than the text without an operator", () => {
        const text = textOf(renderToStaticMarkup(<ConsentText />));

        expect(text).toContain("согласие оператору ООО «НПП ЮВЕЛИРСОФТ» (ИНН 4401040304");
        expect(text).toContain("в сервисе StilFanya");
        expect(text).not.toContain("440122104148");
        expect(CURRENT_CONSENT_VERSION > "2026-11-01.1").toBe(true);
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
