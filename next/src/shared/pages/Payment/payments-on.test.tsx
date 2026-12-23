import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const router = vi.hoisted(() => ({
    isReady: true,
    pathname: "/payment/fail",
    query: {} as Record<string, string>,
    replace: () => Promise.resolve(true),
}));
const auth = vi.hoisted(() => ({
    user: null as { name: string } | null,
    isLoading: false,
}));
const page = vi.hoisted(() => ({ hydrated: true }));

vi.mock("next/router", () => ({ useRouter: () => router }));
vi.mock("@/contexts/AuthContext", () => ({
    useAuth: () => ({ ...auth, isAuthenticated: Boolean(auth.user), logout: vi.fn() }),
}));
vi.mock("@/contexts/AuthModalContext", () => ({
    useAuthModal: () => ({ openAuthModal: vi.fn() }),
}));
// The static renderer below always answers as the server does, i.e. "not yet".
vi.mock("@/shared/hooks/useHydrated", () => ({ useHydrated: () => page.hydrated }));
// The other page tests keep payments off, as CI and today's site do.
vi.mock("@/shared/config/runtime", async (original) => ({
    ...(await original<typeof import("@/shared/config/runtime")>()),
    isAuthEnabled: true,
    isPaymentsEnabled: true,
}));

import PaymentFail from "./PaymentFail";

const textOf = (html: string) =>
    html
        .replace(/<[^>]+>/g, " ")
        .replace(/\s+/g, " ")
        .trim();

describe("payment fail page with payments on", () => {
    beforeEach(() => {
        router.isReady = true;
        router.query = {};
        auth.user = null;
        auth.isLoading = false;
        page.hydrated = true;
    });

    // With nothing after "?" the router is ready at once in the browser, but
    // never on the server: the first render must not depend on it.
    it("first renders in the browser what the server rendered", () => {
        auth.isLoading = true;
        page.hydrated = false;
        router.isReady = false;
        const server = renderToStaticMarkup(<PaymentFail />);
        router.isReady = true;

        expect(renderToStaticMarkup(<PaymentFail />)).toBe(server);
        expect(textOf(server)).toContain("Проверяем заказ…");
    });

    it.each([
        ["the session is still loading", null, true],
        ["the server has not told the order's state yet", { name: "Анна" }, false],
    ])("claims nothing about the money while %s", (_label, user, isLoading) => {
        router.query = { InvId: "1042" };
        auth.user = user;
        auth.isLoading = isLoading;
        const markup = renderToStaticMarkup(<PaymentFail />);
        const card = markup.slice(markup.indexOf("<main"), markup.indexOf("</main>"));
        const text = textOf(card);

        // Inside the live region, so screen readers hear what replaces it.
        expect(card).toMatch(/<div aria-live="polite"><p[^>]*>Проверяем заказ…<\/p>/);
        expect(text).toContain("Не платите ещё раз: деньги не пропадут.");
        expect(text).toContain("укажите номер заказа 1042.");
        expect(text).not.toContain("деньги не списаны");
        expect(card).not.toContain('href="/pricing"');
    });

    it("claims nothing before the address is read", () => {
        router.isReady = false;
        auth.isLoading = true;
        const text = textOf(renderToStaticMarkup(<PaymentFail />));

        expect(text).toContain("Проверяем заказ…");
        expect(text).not.toContain("деньги не списаны");
    });

    it("asks a signed-out visitor to sign in before anyone pays again", () => {
        router.query = { InvId: "1042" };
        const markup = renderToStaticMarkup(<PaymentFail />);
        const text = textOf(markup);

        expect(text).toContain("Войдите в аккаунт, с которого оплачивали заказ");
        expect(text).toContain("Не платите ещё раз: деньги не пропадут.");
        expect(text).not.toContain("деньги не списаны");
        expect(markup).toMatch(/<button[^>]*>Войти<\/button>/);
    });

    it("keeps the plain failure copy when the link names no order", () => {
        const text = textOf(renderToStaticMarkup(<PaymentFail />));

        expect(text).toContain("Оплата не прошла, деньги не списаны.");
        expect(text).not.toContain("Не платите ещё раз");
    });
});
