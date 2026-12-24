import Link from "next/link";
import React, { useEffect, useRef, useState } from "react";
import { ApiError } from "@/services/apiClient";
import Dialog from "@/shared/components/Dialog";
import {
    cancelSubscription,
    getSubscription,
    type SubscriptionStatus,
} from "@/shared/lib/payments/api";
import { FALLBACK_PRODUCTS, findProduct } from "@/shared/lib/payments/products";
import {
    canExtendSubscription,
    formatRuDate,
    renewsByItself,
} from "@/shared/pages/Payment/payment-flow";
import styles from "./index.module.scss";

const MONTHLY_PRICE = findProduct(FALLBACK_PRODUCTS, "subscription_month").priceRub;

/** What there is to cancel: the monthly charge, or a month paid once. */
type Cancellation = "auto-renew" | "subscription";

const CANCEL_TEXT: Record<Cancellation, { action: string; done: string }> = {
    "auto-renew": { action: "Отменить автопродление", done: "Автопродление отменено." },
    subscription: { action: "Отменить подписку", done: "Подписка отменена." },
};

export interface SubscriptionSummary {
    title: string;
    details: string;
    cancel: Cancellation | null;
}

/** What the account page says about the subscription. */
export const describeSubscription = (status: SubscriptionStatus): SubscriptionSummary => {
    const until = formatRuDate(status.activeUntil);
    if (!status.active) {
        return {
            title: "Подписки нет",
            details: until
                ? `Подписка «Своя комната» закончилась ${until} Проекты сохранены, но стены в них можно менять только по подписке.`
                : "С подпиской «Своя комната» можно построить в планировщике свою комнату.",
            cancel: null,
        };
    }
    const title = until
        ? `Подписка «Своя комната» активна до ${until}`
        : "Подписка «Своя комната» активна";
    if (renewsByItself(status)) {
        return {
            title,
            details: `Автопродление включено: ${MONTHLY_PRICE} ₽ спишутся в конце оплаченного месяца.`,
            cancel: "auto-renew",
        };
    }
    if (status.cancelled) {
        return {
            title: `Подписка «Своя комната» отменена${until ? ` и действует до ${until}` : ""}`,
            details:
                "Новых списаний не будет, проекты сохранятся. Если передумаете, продлите подписку новой оплатой.",
            cancel: null,
        };
    }
    const renewal = status.autoRenew
        ? "Автосписания сейчас отключены, деньги сами не спишутся."
        : "Автопродление выключено.";
    return {
        title,
        details: until
            ? `${renewal} Доступ сохранится до ${until} Продлить подписку можно новой оплатой.`
            : renewal,
        // The flag would charge again once the server allows it.
        cancel: status.autoRenew ? "auto-renew" : "subscription",
    };
};

type Load =
    | { kind: "loading" }
    | { kind: "error"; message: string }
    | { kind: "ready"; status: SubscriptionStatus };

const errorText = (caught: unknown, fallback: string) => {
    // A crash has only Nest's English «Internal server error» to say.
    if (caught instanceof ApiError && caught.status === 500) return fallback;
    return caught instanceof Error && caught.message ? caught.message : fallback;
};

export interface SubscriptionSectionViewProps {
    load: Load;
    confirmOpen: boolean;
    cancelling: boolean;
    feedback: { kind: "success" | "error"; text: string } | null;
    onAskCancel: () => void;
    onConfirmCancel: () => void;
    onDismiss: () => void;
    /** Takes the focus once the cancel button is gone. */
    headingRef?: React.Ref<HTMLHeadingElement>;
}

export const SubscriptionSectionView: React.FC<SubscriptionSectionViewProps> = ({
    load,
    confirmOpen,
    cancelling,
    feedback,
    onAskCancel,
    onConfirmCancel,
    onDismiss,
    headingRef,
}) => {
    const summary = load.kind === "ready" ? describeSubscription(load.status) : null;
    const until = load.kind === "ready" ? formatRuDate(load.status.activeUntil) : null;
    const cancel = summary?.cancel ?? null;

    return (
        <section className={styles.section} aria-labelledby="account-subscription">
            <h2 id="account-subscription" ref={headingRef} tabIndex={-1}>
                Подписка
            </h2>
            {load.kind === "loading" ? <p className={styles.text}>Загружаем подписку…</p> : null}
            {load.kind === "error" ? (
                <p className={`${styles.feedback} ${styles.error}`} role="alert">
                    {load.message}
                </p>
            ) : null}
            {summary ? (
                <>
                    <p className={styles.value}>
                        <strong>{summary.title}</strong>
                    </p>
                    <p className={styles.text}>{summary.details}</p>
                </>
            ) : null}
            {feedback ? (
                <p
                    className={`${styles.feedback} ${styles[feedback.kind]}`}
                    role={feedback.kind === "error" ? "alert" : "status"}
                >
                    {feedback.text}
                </p>
            ) : null}
            {summary ? (
                <div className={styles.actions}>
                    {cancel ? (
                        <button className={styles.secondary} onClick={onAskCancel} type="button">
                            {CANCEL_TEXT[cancel].action}
                        </button>
                    ) : null}
                    {load.kind === "ready" &&
                    (!load.status.active || canExtendSubscription(load.status)) ? (
                        <Link className={styles.primary} href="/pricing">
                            Тарифы
                        </Link>
                    ) : null}
                </div>
            ) : null}
            {cancel ? (
                <Dialog
                    actions={
                        <>
                            <button
                                data-variant="primary"
                                disabled={cancelling}
                                onClick={onConfirmCancel}
                                type="button"
                            >
                                {cancelling ? "Отменяем…" : CANCEL_TEXT[cancel].action}
                            </button>
                            <button disabled={cancelling} onClick={onDismiss} type="button">
                                Оставить
                            </button>
                        </>
                    }
                    closeLabel="Закрыть"
                    onCancel={cancelling ? undefined : onDismiss}
                    onClose={onDismiss}
                    open={confirmOpen}
                    title={`${CANCEL_TEXT[cancel].action}?`}
                >
                    <p>
                        {until
                            ? `Подписка будет действовать до ${until} Проекты сохранятся и после этой даты. `
                            : "Проекты сохранятся. "}
                        Новых списаний не будет.
                    </p>
                    <p>
                        Сама по себе отмена не возвращает уже оплаченные деньги. Как их вернуть,
                        написано в{" "}
                        <Link className={styles.linkButton} href="/refund">
                            условиях возврата
                        </Link>
                        .
                    </p>
                </Dialog>
            ) : null}
        </section>
    );
};

/** The «Своя комната» subscription: end date, auto-renewal and cancellation. */
const SubscriptionSection: React.FC = () => {
    const [load, setLoad] = useState<Load>({ kind: "loading" });
    const [confirmOpen, setConfirmOpen] = useState(false);
    const [cancelling, setCancelling] = useState(false);
    const [feedback, setFeedback] = useState<SubscriptionSectionViewProps["feedback"]>(null);
    const headingRef = useRef<HTMLHeadingElement>(null);

    useEffect(() => {
        const controller = new AbortController();
        getSubscription(controller.signal)
            .then((status) => setLoad({ kind: "ready", status }))
            .catch((caught: unknown) => {
                if (controller.signal.aborted) return;
                setLoad({
                    kind: "error",
                    message: errorText(caught, "Не удалось загрузить подписку."),
                });
            });
        return () => controller.abort();
    }, []);

    // The cancel button that had the focus is no longer on the page. Somebody who
    // has moved on to another field meanwhile keeps typing there.
    useEffect(() => {
        const nothingFocused = !document.activeElement || document.activeElement === document.body;
        if (feedback?.kind === "success" && nothingFocused) headingRef.current?.focus();
    }, [feedback]);

    const confirmCancel = async () => {
        const cancel = load.kind === "ready" ? describeSubscription(load.status).cancel : null;
        if (!cancel) return;
        setCancelling(true);
        setFeedback(null);
        try {
            await cancelSubscription();
            setLoad((current) =>
                current.kind === "ready"
                    ? {
                          kind: "ready",
                          status: { ...current.status, autoRenew: false, cancelled: true },
                      }
                    : current,
            );
            setFeedback({ kind: "success", text: CANCEL_TEXT[cancel].done });
        } catch (caught) {
            setFeedback({
                kind: "error",
                text: errorText(caught, "Отменить не удалось. Попробуйте ещё раз."),
            });
        } finally {
            setCancelling(false);
            setConfirmOpen(false);
        }
    };

    return (
        <SubscriptionSectionView
            cancelling={cancelling}
            confirmOpen={confirmOpen}
            feedback={feedback}
            headingRef={headingRef}
            load={load}
            onAskCancel={() => {
                setFeedback(null);
                setConfirmOpen(true);
            }}
            onConfirmCancel={confirmCancel}
            onDismiss={() => {
                if (!cancelling) setConfirmOpen(false);
            }}
        />
    );
};

export default SubscriptionSection;
