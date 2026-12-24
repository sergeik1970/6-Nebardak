import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FALLBACK_PRODUCTS } from "./products";

const originalAuthEnabled = process.env.NEXT_PUBLIC_AUTH_ENABLED;
const originalApiUrl = process.env.NEXT_PUBLIC_API_URL;

const loadApi = async (authEnabled = "true") => {
    process.env.NEXT_PUBLIC_AUTH_ENABLED = authEnabled;
    delete process.env.NEXT_PUBLIC_API_URL;
    vi.resetModules();
    return import("./api");
};

const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
    });

const call = (index = 0) => {
    const [url, init] = vi.mocked(fetch).mock.calls[index];
    return {
        url,
        method: init?.method,
        headers: init?.headers as Record<string, string>,
        body: init?.body === undefined ? undefined : JSON.parse(String(init.body)),
    };
};

describe("payments API client", () => {
    beforeEach(() => {
        vi.stubGlobal("fetch", vi.fn());
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        if (originalAuthEnabled === undefined) delete process.env.NEXT_PUBLIC_AUTH_ENABLED;
        else process.env.NEXT_PUBLIC_AUTH_ENABLED = originalAuthEnabled;
        if (originalApiUrl === undefined) delete process.env.NEXT_PUBLIC_API_URL;
        else process.env.NEXT_PUBLIC_API_URL = originalApiUrl;
    });

    it("reads the server's prices and drops entries it does not understand", async () => {
        const { getProducts } = await loadApi();
        vi.mocked(fetch).mockResolvedValueOnce(
            json(200, [
                { id: "subscription_month", title: "Своя комната", priceRub: 450, period: "month" },
                { id: "designer_service", title: "Доработка", priceRub: 3000 },
                { id: "unknown", title: "?", priceRub: 1 },
                { id: "designer_service", title: "Без цены" },
            ]),
        );

        await expect(getProducts()).resolves.toEqual([
            { id: "subscription_month", title: "Своя комната", priceRub: 450, period: "month" },
            { id: "designer_service", title: "Доработка", priceRub: 3000 },
        ]);
        expect(call()).toMatchObject({ url: "/api/payments/products", method: "GET" });
        expect(call().headers).not.toHaveProperty("X-Requested-With");
    });

    it("falls back to the built-in prices when the API fails or is off", async () => {
        const { loadProducts } = await loadApi();
        vi.mocked(fetch)
            .mockResolvedValueOnce(json(404, { message: "Not Found" }))
            .mockResolvedValueOnce(json(200, []));
        await expect(loadProducts()).resolves.toEqual(FALLBACK_PRODUCTS);
        await expect(loadProducts()).resolves.toEqual(FALLBACK_PRODUCTS);

        const disabled = await loadApi("false");
        await expect(disabled.loadProducts()).resolves.toEqual(FALLBACK_PRODUCTS);
        expect(fetch).toHaveBeenCalledTimes(2);
    });

    it("starts a checkout with the consents and the CSRF marker", async () => {
        const { startCheckout } = await loadApi();
        vi.mocked(fetch).mockResolvedValueOnce(
            json(200, {
                url: "https://auth.robokassa.ru/Merchant/Index.aspx?InvId=1000",
                invId: 1000,
            }),
        );

        await expect(
            startCheckout({
                product: "subscription_month",
                projectId: "7c1f",
                offerConsent: true,
                recurringConsent: true,
            }),
        ).resolves.toMatchObject({ invId: 1000 });
        expect(call()).toMatchObject({
            url: "/api/payments/checkout",
            method: "POST",
            headers: { "X-Requested-With": "stylefinder" },
            body: {
                product: "subscription_month",
                projectId: "7c1f",
                offerConsent: true,
                recurringConsent: true,
            },
        });
    });

    it("surfaces the server's Russian message on a refused checkout", async () => {
        const { startCheckout } = await loadApi();
        vi.mocked(fetch).mockResolvedValueOnce(json(400, { message: "Примите условия оферты" }));

        await expect(
            startCheckout({ product: "designer_service", offerConsent: true }),
        ).rejects.toMatchObject({ status: 400, message: "Примите условия оферты" });
    });

    it("reads an order and the subscription", async () => {
        const { getOrder, getSubscription } = await loadApi();
        const order = {
            invId: 1001,
            product: "designer_service",
            status: "paid",
            amountRub: 3000,
            paidAt: "2026-12-10T10:00:00.000Z",
            needsDesignerForm: true,
        };
        const subscription = {
            active: true,
            activeUntil: "2027-01-10T10:00:00.000Z",
            autoRenew: false,
            cancelled: false,
            recurringAvailable: false,
        };
        vi.mocked(fetch)
            .mockResolvedValueOnce(json(200, order))
            .mockResolvedValueOnce(json(200, subscription));

        await expect(getOrder(1001)).resolves.toEqual(order);
        await expect(getSubscription()).resolves.toEqual(subscription);
        expect(call(0)).toMatchObject({ url: "/api/payments/orders/1001", method: "GET" });
        expect(call(1)).toMatchObject({ url: "/api/payments/subscription", method: "GET" });
    });

    it("cancels auto-renewal and sends the designer form as writes", async () => {
        const { cancelSubscription, sendDesignerRequest } = await loadApi();
        vi.mocked(fetch)
            .mockResolvedValueOnce(new Response(null, { status: 204 }))
            .mockResolvedValueOnce(json(201, { ok: true }));
        const request = {
            invId: 1001,
            priceSegment: "middle" as const,
            contactName: "Анна",
            contact: "@anna",
            contactTime: "после 18:00",
        };

        await expect(cancelSubscription()).resolves.toBeUndefined();
        await expect(sendDesignerRequest(request)).resolves.toBeUndefined();
        expect(call(0)).toMatchObject({
            url: "/api/payments/subscription/cancel",
            method: "POST",
            headers: { "X-Requested-With": "stylefinder" },
        });
        expect(call(1)).toMatchObject({
            url: "/api/payments/designer-requests",
            method: "POST",
            headers: { "X-Requested-With": "stylefinder" },
            body: request,
        });
    });
});
