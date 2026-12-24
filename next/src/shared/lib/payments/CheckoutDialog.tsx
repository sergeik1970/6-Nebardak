import Link from "next/link";
import React, { useEffect, useId, useState } from "react";
import { ApiError } from "@/services/apiClient";
import Checkbox from "@/shared/components/Checkbox";
import Dialog from "@/shared/components/Dialog";
import { startCheckout, type CheckoutRequest, type CheckoutResponse } from "./api";
import { formatProductPrice, type PaymentProduct } from "./products";
import styles from "./CheckoutDialog.module.scss";

/** Robokassa's payment page; the checkout answer may send people nowhere else. */
export const ROBOKASSA_ORIGIN = "https://auth.robokassa.ru";

const GENERIC_ERROR = "Не удалось перейти к оплате. Попробуйте ещё раз.";

export const isRobokassaUrl = (url: unknown): url is string => {
    if (typeof url !== "string") return false;
    try {
        return new URL(url).origin === ROBOKASSA_ORIGIN;
    } catch {
        return false;
    }
};

/** Auto-debit consent is asked only for the subscription and only once Robokassa allows it. */
export const needsRecurringConsent = (
    product: Pick<PaymentProduct, "id">,
    recurringAvailable: boolean | null,
) => product.id === "subscription_month" && recurringAvailable === true;

/**
 * The subscription's terms depend on the server's answer: until it comes
 * the dialog neither offers a month without auto-debit nor lets anyone pay.
 */
export const isRecurringUnknown = (
    product: Pick<PaymentProduct, "id">,
    recurringAvailable: boolean | null,
) => product.id === "subscription_month" && recurringAvailable === null;

export const canSubmitCheckout = (consents: {
    offer: boolean;
    recurring: boolean;
    recurringRequired: boolean;
}) => consents.offer && (!consents.recurringRequired || consents.recurring);

export const checkoutErrorMessage = (error: unknown): string => {
    if (error instanceof ApiError) {
        if (error.status === 401) return "Войдите в аккаунт, чтобы оформить покупку.";
        return error.message || GENERIC_ERROR;
    }
    return GENERIC_ERROR;
};

export interface CheckoutInput {
    product: Pick<PaymentProduct, "id">;
    projectId?: string;
    recurringAvailable: boolean | null;
    recurringConsent: boolean;
}

export interface CheckoutDeps {
    start?: (request: CheckoutRequest) => Promise<CheckoutResponse>;
    navigate?: (url: string) => void;
}

/**
 * Creates the order and leaves for Robokassa. Throws an Error whose message
 * is ready to show; on success the page is already navigating away.
 */
export const runCheckout = async (
    input: CheckoutInput,
    { start = startCheckout, navigate = (url) => window.location.assign(url) }: CheckoutDeps = {},
): Promise<void> => {
    const request: CheckoutRequest = {
        product: input.product.id,
        offerConsent: true,
        ...(input.projectId ? { projectId: input.projectId } : {}),
        ...(needsRecurringConsent(input.product, input.recurringAvailable)
            ? { recurringConsent: input.recurringConsent }
            : {}),
    };
    let response: CheckoutResponse;
    try {
        response = await start(request);
    } catch (error) {
        throw new Error(checkoutErrorMessage(error));
    }
    if (!isRobokassaUrl(response?.url)) throw new Error(GENERIC_ERROR);
    navigate(response.url);
};

const DESCRIPTIONS: Record<PaymentProduct["id"], string> = {
    subscription_month:
        "Постройте в планировщике свою комнату: стены, двери и окна, комната по размерам, файлы чертежа. Мебель и варианты расстановки — как прежде.",
    designer_service:
        "Специалист доработает расстановку мебели и подберёт мебель для покупки в выбранном ценовом сегменте. После оплаты заполните короткую анкету, и мы свяжемся с вами.",
};

/**
 * What paying before the end date buys. The server sells the subscription only
 * with the auto-debit consent once Robokassa allows it, so an extension then
 * also turns auto-renewal on, even when the person had cancelled it.
 */
export const extensionNote = (recurringAvailable: boolean | null): string =>
    recurringAvailable === true
        ? "Месяц добавится к текущей дате окончания подписки. После оплаты включится автопродление."
        : "Месяц добавится к текущей дате окончания подписки.";

const TITLES: Record<PaymentProduct["id"], string> = {
    subscription_month: "Подписка «Своя комната»",
    designer_service: "Доработка плана профессионалом",
};

export interface CheckoutDialogProps {
    product: PaymentProduct;
    projectId?: string;
    /**
     * Robokassa allows monthly auto-debit (GET /api/payments/subscription);
     * null while that answer is still on its way.
     */
    recurringAvailable: boolean | null;
    /** The subscription still runs: the payment adds a month to its end date. */
    extending?: boolean;
    open: boolean;
    onClose: () => void;
}

const CheckoutDialog: React.FC<CheckoutDialogProps> = ({
    product,
    projectId,
    recurringAvailable,
    extending = false,
    open,
    onClose,
}) => {
    const formId = useId();
    const [offer, setOffer] = useState(false);
    const [recurring, setRecurring] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");

    // Every opening asks for the consents again.
    useEffect(() => {
        if (open) return;
        setOffer(false);
        setRecurring(false);
        setBusy(false);
        setError("");
    }, [open]);

    const recurringRequired = needsRecurringConsent(product, recurringAvailable);
    const termsLoading = isRecurringUnknown(product, recurringAvailable);
    const ready = !termsLoading && canSubmitCheckout({ offer, recurring, recurringRequired });
    const price = formatProductPrice(product);

    // An error about the former terms means nothing once they change.
    useEffect(() => {
        setError("");
    }, [recurringRequired]);

    const submit = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!ready || busy) return;
        setBusy(true);
        setError("");
        try {
            await runCheckout({
                product,
                projectId,
                recurringAvailable,
                recurringConsent: recurring,
            });
            // Keep the button busy while the browser leaves for Robokassa.
        } catch (failure) {
            setError(failure instanceof Error ? failure.message : GENERIC_ERROR);
            setBusy(false);
        }
    };

    return (
        <Dialog
            open={open}
            title={TITLES[product.id]}
            onCancel={busy ? undefined : onClose}
            onClose={onClose}
            closeLabel="Закрыть"
            isolateKeys
            actions={
                <>
                    <button
                        type="submit"
                        form={formId}
                        data-variant="primary"
                        disabled={!ready || busy}
                        aria-busy={busy}
                    >
                        {busy ? "Переходим к оплате…" : `Оплатить ${price}`}
                    </button>
                    <button type="button" onClick={onClose} disabled={busy}>
                        Отмена
                    </button>
                </>
            }
        >
            <form className={styles.form} id={formId} onSubmit={submit} noValidate>
                <p className={styles.price}>{price}</p>
                <p>{extending ? extensionNote(recurringAvailable) : DESCRIPTIONS[product.id]}</p>
                <Checkbox
                    checked={offer}
                    className={styles.consent}
                    description={
                        <Link href="/offer" target="_blank">
                            Публичная оферта
                        </Link>
                    }
                    disabled={busy}
                    label="Принимаю условия оферты"
                    onChange={(event) => setOffer(event.target.checked)}
                    required
                />
                {termsLoading ? (
                    <p className={styles.note} role="status">
                        Проверяем условия подписки…
                    </p>
                ) : recurringRequired ? (
                    <Checkbox
                        checked={recurring}
                        className={styles.consent}
                        disabled={busy}
                        label={`Согласен на ежемесячное автосписание ${product.priceRub} ₽, отменить можно в личном кабинете`}
                        onChange={(event) => setRecurring(event.target.checked)}
                        required
                    />
                ) : product.id === "subscription_month" ? (
                    <p className={styles.note}>
                        Доступ на месяц без автосписания. За 3 дня до окончания напомним на почту,
                        чтобы вы могли продлить.
                    </p>
                ) : null}
                <p className={styles.note}>Оплата через Робокассу, чек придёт на почту.</p>
                {error ? (
                    <p className={styles.error} role="alert">
                        {error}
                    </p>
                ) : null}
            </form>
        </Dialog>
    );
};

export default CheckoutDialog;
