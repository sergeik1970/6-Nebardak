import type { ParsedUrlQuery } from "querystring";
import { ApiError } from "@/services/apiClient";
import { isAuthEnabled, isPaymentsEnabled } from "@/shared/config/runtime";
import {
    getOrder,
    type DesignerRequest,
    type PaymentOrder,
    type PriceSegment,
    type SubscriptionStatus,
} from "@/shared/lib/payments/api";

/** Payments need accounts: an order always belongs to a signed-in person. */
export const paymentsAvailable = isPaymentsEnabled && isAuthEnabled;

/**
 * Robokassa returns the order number as `InvId` on the Success and Fail
 * pages. Only a plain positive integer is accepted.
 */
export const readInvId = (query: ParsedUrlQuery): number | null => {
    const raw = query.InvId ?? query.invId ?? query.inv_id;
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (typeof value !== "string" || !/^\d{1,15}$/.test(value)) return null;
    const invId = Number(value);
    return Number.isSafeInteger(invId) && invId > 0 ? invId : null;
};

/** How long a silent server keeps people waiting before they can ask again. */
export const ANSWER_TIMEOUT_MS = 15_000;

export interface PollOptions {
    load?: (invId: number, signal?: AbortSignal) => Promise<PaymentOrder>;
    wait?: (ms: number, signal?: AbortSignal) => Promise<void>;
    attempts?: number;
    intervalMs?: number;
    /** The longest wait for one answer. */
    timeoutMs?: number;
    signal?: AbortSignal;
}

export interface PollResult {
    order: PaymentOrder;
    /** False when the order was still pending after the last attempt. */
    settled: boolean;
}

const sleep = (ms: number, signal?: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, ms);
        signal?.addEventListener(
            "abort",
            () => {
                clearTimeout(timer);
                reject(new DOMException("Aborted", "AbortError"));
            },
            { once: true },
        );
    });

const withTimeout = <T>(answer: Promise<T>, ms: number): Promise<T> => {
    let timer: ReturnType<typeof setTimeout>;
    const silence = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("No answer")), ms);
    });
    return Promise.race([answer, silence]).finally(() => clearTimeout(timer));
};

/**
 * Asks for the order until Robokassa's ResultURL has settled it. The browser
 * often comes back before the server has heard from Robokassa, so a pending
 * answer is normal for a few seconds. Errors and a silent server are not
 * retried: the person is offered to check again.
 */
export const pollOrder = async (
    invId: number,
    {
        load = getOrder,
        wait = sleep,
        attempts = 20,
        intervalMs = 3000,
        timeoutMs = ANSWER_TIMEOUT_MS,
        signal,
    }: PollOptions = {},
): Promise<PollResult> => {
    let order = await withTimeout(load(invId, signal), timeoutMs);
    for (let attempt = 1; attempt < attempts && order.status === "pending"; attempt += 1) {
        await wait(intervalMs, signal);
        order = await withTimeout(load(invId, signal), timeoutMs);
    }
    return { order, settled: order.status !== "pending" };
};

export const orderErrorMessage = (error: unknown): string => {
    if (error instanceof ApiError) {
        if (error.status === 401) return "Войдите в аккаунт, с которого оплачивали заказ.";
        if (error.status === 404)
            return "Заказ не найден. Проверьте ссылку или откройте её из того же аккаунта.";
        // A crash has only Nest's English «Internal server error» to say.
        if (error.message && error.status !== 500) return error.message;
    }
    return "Не удалось узнать состояние оплаты. Попробуйте обновить страницу.";
};

/**
 * The person's own flag stays on when recurring charges are switched off on
 * the server, but nothing is charged then: such a subscription just ends.
 */
export const renewsByItself = (subscription: SubscriptionStatus): boolean =>
    subscription.autoRenew && subscription.recurringAvailable;

/**
 * One more month is sold early only when nothing renews the subscription by
 * itself; the server then counts it from the current end date.
 */
export const canExtendSubscription = (subscription: SubscriptionStatus | null): boolean =>
    subscription !== null && subscription.active && !renewsByItself(subscription);

const DATE_FORMAT = new Intl.DateTimeFormat("ru-RU", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Europe/Moscow",
});

/** «10 января 2027 г.» in Moscow time, or null for a missing or broken date. */
export const formatRuDate = (iso: string | null | undefined): string | null => {
    if (!iso) return null;
    const time = Date.parse(iso);
    return Number.isFinite(time) ? DATE_FORMAT.format(time) : null;
};

export const PRICE_SEGMENTS: readonly { value: PriceSegment; label: string; hint: string }[] = [
    { value: "economy", label: "Эконом", hint: "Масс-маркет, разумные цены" },
    { value: "middle", label: "Средний", hint: "Баланс цены и качества" },
    { value: "premium", label: "Премиум", hint: "Дизайнерская мебель и материалы" },
];

/** Same limits as the server's designer_request columns. */
export const DESIGNER_LIMITS = {
    contactName: 120,
    contact: 120,
    contactTime: 120,
    comment: 2000,
} as const;

export interface DesignerFormValues {
    priceSegment: PriceSegment | "";
    contactName: string;
    contact: string;
    contactTime: string;
    comment: string;
}

export type DesignerFormErrors = Partial<Record<keyof DesignerFormValues, string>>;

const PHONE = /^\+?\d{10,15}$/;
const TELEGRAM = /^(?:@|(?:https?:\/\/)?t\.me\/)?[A-Za-z][A-Za-z0-9_]{4,31}$/;

/** A phone number with 10–15 digits or a Telegram username (@name or t.me/name). */
export const isPlausibleContact = (value: string): boolean => {
    const trimmed = value.trim();
    return PHONE.test(trimmed.replace(/[\s()-]/g, "")) || TELEGRAM.test(trimmed);
};

export const validateDesignerForm = (values: DesignerFormValues): DesignerFormErrors => {
    const errors: DesignerFormErrors = {};
    if (!values.priceSegment) errors.priceSegment = "Выберите ценовой сегмент.";
    const name = values.contactName.trim();
    if (name.length < 2) errors.contactName = "Укажите, как к вам обращаться.";
    else if (name.length > DESIGNER_LIMITS.contactName) errors.contactName = "Слишком длинное имя.";
    const contact = values.contact.trim();
    if (!contact) errors.contact = "Укажите телефон или Telegram.";
    else if (contact.length > DESIGNER_LIMITS.contact || !isPlausibleContact(contact)) {
        errors.contact =
            "Укажите телефон, например +7 900 123-45-67, или Telegram, например @name.";
    }
    if (values.contactTime.trim().length > DESIGNER_LIMITS.contactTime) {
        errors.contactTime = "Слишком длинный ответ.";
    }
    if (values.comment.trim().length > DESIGNER_LIMITS.comment) {
        errors.comment = `Комментарий длиннее ${DESIGNER_LIMITS.comment} символов.`;
    }
    return errors;
};

/** The request body; empty optional answers are left out. */
export const toDesignerRequest = (
    invId: number,
    values: DesignerFormValues & { priceSegment: PriceSegment },
): DesignerRequest => {
    const contactTime = values.contactTime.trim();
    const comment = values.comment.trim();
    return {
        invId,
        priceSegment: values.priceSegment,
        contactName: values.contactName.trim(),
        contact: values.contact.trim(),
        ...(contactTime ? { contactTime } : {}),
        ...(comment ? { comment } : {}),
    };
};
