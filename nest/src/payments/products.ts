/**
 * What the site sells. The one place prices live: the API hands them to the
 * planner (next/src/shared/lib/payments/products.ts keeps only fallbacks with
 * the same ids).
 */
export const PAYMENT_PRODUCT_IDS = [
    "subscription_month",
    "designer_service",
] as const;
export type PaymentProductId = (typeof PAYMENT_PRODUCT_IDS)[number];

/**
 * What the receipt printed with the payment says (54-FZ): "full_payment" when
 * the service starts at once, "full_prepayment" when the work comes later.
 * The latter needs a second receipt once the result is handed over
 * (final-receipts.service.ts).
 */
export const RECEIPT_METHODS = ["full_payment", "full_prepayment"] as const;
export type ReceiptMethod = (typeof RECEIPT_METHODS)[number];

export interface PaymentProduct {
    id: PaymentProductId;
    /** Shown on the site. */
    title: string;
    amountKopecks: number;
    /**
     * Robokassa's Description and the item name on the receipt, so it has to
     * say what was bought: at most 100 characters (the receipt allows 128),
     * no special characters.
     */
    description: string;
    receiptMethod: ReceiptMethod;
    period?: "month";
}

export const PAYMENT_PRODUCTS: Record<PaymentProductId, PaymentProduct> = {
    subscription_month: {
        id: "subscription_month",
        title: "Своя комната",
        amountKopecks: 500_00,
        description: "Подписка Своя комната на 1 месяц",
        receiptMethod: "full_payment",
        period: "month",
    },
    designer_service: {
        id: "designer_service",
        title: "Доработка плана профессионалом",
        amountKopecks: 3000_00,
        description: "Доработка плана профессионалом",
        receiptMethod: "full_prepayment",
    },
};

export interface PublicProduct {
    id: PaymentProductId;
    title: string;
    priceRub: number;
    period?: "month";
}

export const isPaymentProductId = (value: unknown): value is PaymentProductId =>
    typeof value === "string" &&
    (PAYMENT_PRODUCT_IDS as readonly string[]).includes(value);

export const publicProducts = (): PublicProduct[] =>
    PAYMENT_PRODUCT_IDS.map((id) => {
        const product = PAYMENT_PRODUCTS[id];
        return {
            id,
            title: product.title,
            priceRub: product.amountKopecks / 100,
            ...(product.period ? { period: product.period } : {}),
        };
    });
