import { apiRequest } from "@/services/apiClient";
import {
    FALLBACK_PRODUCTS,
    isPaymentProductId,
    type PaymentProduct,
    type PaymentProductId,
} from "./products";

/**
 * Client for /api/payments. It goes through the same same-origin request
 * helper as the account API: the session cookie travels automatically and
 * every write carries the CSRF marker.
 */

export interface CheckoutRequest {
    product: PaymentProductId;
    projectId?: string;
    /** The offer has to be accepted for every purchase. */
    offerConsent: true;
    /** Consent to monthly auto-debit; asked only when recurring charges are on. */
    recurringConsent?: boolean;
}

export interface CheckoutResponse {
    /** Robokassa's payment page, opened by a top-level navigation. */
    url: string;
    invId: number;
}

export type PaymentOrderStatus = "pending" | "paid" | "failed" | "cancelled";

export interface PaymentOrder {
    invId: number;
    product: PaymentProductId;
    status: PaymentOrderStatus;
    amountRub: number;
    paidAt: string | null;
    /** A paid professional refinement still waiting for the client's form. */
    needsDesignerForm: boolean;
}

export interface SubscriptionStatus {
    active: boolean;
    activeUntil: string | null;
    autoRenew: boolean;
    /** Cancelled by the client; access still lasts until `activeUntil`. */
    cancelled: boolean;
    /** Robokassa has approved recurring charges for this shop. */
    recurringAvailable: boolean;
}

export type PriceSegment = "economy" | "middle" | "premium";

export interface DesignerRequest {
    invId: number;
    priceSegment: PriceSegment;
    contactName: string;
    contact: string;
    contactTime?: string;
    comment?: string;
    projectId?: string;
}

const isProduct = (value: unknown): value is PaymentProduct => {
    if (!value || typeof value !== "object") return false;
    const item = value as Record<string, unknown>;
    return (
        isPaymentProductId(item.id) &&
        typeof item.title === "string" &&
        typeof item.priceRub === "number" &&
        Number.isFinite(item.priceRub) &&
        item.priceRub > 0 &&
        (item.period === undefined || item.period === "month")
    );
};

export const getProducts = async (signal?: AbortSignal): Promise<PaymentProduct[]> => {
    const products = await apiRequest<unknown>("/payments/products", {
        fallbackMessage: "Не удалось загрузить цены.",
        signal,
    });
    return Array.isArray(products) ? products.filter(isProduct) : [];
};

/** Prices from the server, or the built-in copies when it cannot answer. */
export const loadProducts = async (signal?: AbortSignal): Promise<PaymentProduct[]> => {
    try {
        const products = await getProducts(signal);
        return products.length ? products : [...FALLBACK_PRODUCTS];
    } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") throw error;
        return [...FALLBACK_PRODUCTS];
    }
};

export const startCheckout = (request: CheckoutRequest): Promise<CheckoutResponse> =>
    apiRequest<CheckoutResponse>("/payments/checkout", {
        method: "POST",
        body: request,
        fallbackMessage: "Не удалось перейти к оплате. Попробуйте ещё раз.",
    });

export const getOrder = (invId: number, signal?: AbortSignal): Promise<PaymentOrder> =>
    apiRequest<PaymentOrder>(`/payments/orders/${encodeURIComponent(String(invId))}`, {
        fallbackMessage: "Не удалось узнать состояние оплаты.",
        signal,
    });

export const getSubscription = (signal?: AbortSignal): Promise<SubscriptionStatus> =>
    apiRequest<SubscriptionStatus>("/payments/subscription", {
        fallbackMessage: "Не удалось загрузить подписку.",
        signal,
    });

/** Stops future charges and keeps the paid month; no money goes back. */
export const cancelSubscription = async (): Promise<void> => {
    await apiRequest<unknown>("/payments/subscription/cancel", {
        method: "POST",
        fallbackMessage: "Отменить не удалось. Попробуйте ещё раз.",
    });
};

export const sendDesignerRequest = async (request: DesignerRequest): Promise<void> => {
    await apiRequest<unknown>("/payments/designer-requests", {
        method: "POST",
        body: request,
        fallbackMessage: "Не удалось отправить заявку. Попробуйте ещё раз.",
    });
};
