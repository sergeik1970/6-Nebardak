/** What the site sells; the ids match nest/src/payments/products.ts. */
export type PaymentProductId = "subscription_month" | "designer_service";

export interface PaymentProduct {
    id: PaymentProductId;
    title: string;
    priceRub: number;
    /** Only the subscription repeats; a one-off service has no period. */
    period?: "month";
}

/**
 * The server owns the prices (GET /api/payments/products). These copies are
 * only shown while that answer is on its way or when the API is unreachable.
 */
export const FALLBACK_PRODUCTS: readonly PaymentProduct[] = [
    { id: "subscription_month", title: "Своя комната", priceRub: 500, period: "month" },
    { id: "designer_service", title: "Доработка плана профессионалом", priceRub: 3000 },
];

export const isPaymentProductId = (value: unknown): value is PaymentProductId =>
    value === "subscription_month" || value === "designer_service";

export const findProduct = (
    products: readonly PaymentProduct[],
    id: PaymentProductId,
): PaymentProduct =>
    products.find((product) => product.id === id) ??
    (FALLBACK_PRODUCTS.find((product) => product.id === id) as PaymentProduct);

/** «500 ₽/мес» for the subscription, «3000 ₽» for a one-off service. */
export const formatProductPrice = (product: Pick<PaymentProduct, "priceRub" | "period">) =>
    `${product.priceRub} ₽${product.period === "month" ? "/мес" : ""}`;
