import { LEGAL_OPERATOR } from "@/shared/legal/operator";
import { FALLBACK_PRODUCTS, findProduct } from "@/shared/lib/payments/products";

/** Edition of the public offer (/offer). */
export const CURRENT_OFFER_DATE = "23 декабря 2026 г.";

/** Edition of the refund terms (/refund). */
export const CURRENT_REFUND_DATE = "23 декабря 2026 г.";

/**
 * Prices quoted in the legal texts. They come from the same list the
 * checkout shows, so the offer cannot quote a price the site no longer
 * charges; the server's nest/src/payments/products.ts must agree with it.
 */
export const SUBSCRIPTION_PRICE_RUB = findProduct(FALLBACK_PRODUCTS, "subscription_month").priceRub;
export const DESIGNER_SERVICE_PRICE_RUB = findProduct(
    FALLBACK_PRODUCTS,
    "designer_service",
).priceRub;

/** Robokassa, the payment service named in the offer and the privacy policy. */
export const PAYMENT_PROVIDER = "ООО «Робокасса»";

/**
 * The seller in the offer and the refund terms: the company (ООО) that
 * receives the payments through Robokassa. Robokassa's moderation checks
 * these details, so every value in square brackets must be filled in (and
 * the texts reviewed by a lawyer) before the live shop opens; until then
 * both pages show the draft banner.
 */
export const LEGAL_SELLER = {
    name: "ООО «НПП ЮВЕЛИРСОФТ»",
    fullName: "Общество с ограниченной ответственностью «НПП ЮВЕЛИРСОФТ»",
    inn: "4401040304",
    kpp: "440101001",
    ogrn: "1034408638142",
    legalAddress: "156011, Костромская область, г. Кострома, ул. Суслова, д. 2а",
    postalAddress: "156000, г. Кострома, а/я 20",
    phone: "+7 905 150-52-04",
    email: LEGAL_OPERATOR.email,
} as const;

/** Service terms quoted in the offer (clause 4.3). */
export const DESIGNER_SERVICE_TERMS = {
    contactWithin: "2 рабочих дней",
    resultWithin: "5 рабочих дней",
} as const;

/** True while any seller detail or service term is still a placeholder. */
export const hasPaymentLegalPlaceholders = (): boolean =>
    [...Object.values(LEGAL_SELLER), ...Object.values(DESIGNER_SERVICE_TERMS)].some((value) =>
        value.startsWith("["),
    );
