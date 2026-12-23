import Link from "next/link";
import React, { useEffect, useState } from "react";
import Dialog from "@/shared/components/Dialog";
import {
    cancelAutoRenew,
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

export interface SubscriptionSummary {
    title: string;
    details: string;
    /** «Отменить автопродление» is offered. */
    canCancel: boolean;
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
            canCancel: false,
        };
    }
    const title = until
        ? `Подписка «Своя комната» активна до ${until}`
        : "Подписка «Своя комната» активна";
    if (renewsByItself(status)) {
        return {
            title,
            details: `Автопродление включено: ${MONTHLY_PRICE} ₽ спишутся в конце оплаченного месяца.`,
            canCancel: true,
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
        canCancel: status.autoRenew,
    };
};

type Load =
    | { kind: "loading" }
    | { kind: "error"; message: string }
    | { kind: "ready"; status: SubscriptionStatus };

const errorText = (caught: unknown, fallback: string) =>
    caught instanceof Error && caught.message ? caught.message : fallback;

export interface SubscriptionSectionViewProps {
    load: Load;
    confirmOpen: boolean;
    cancelling: boolean;
    feedback: { kind: "success" | "error"; text: string } | null;
    onAskCancel: () => void;
    onConfirmCancel: () => void;
    onDismiss: () => void;
}

export const SubscriptionSectionView: React.FC<SubscriptionSectionViewProps> = ({
    load,
    confirmOpen,
    cancelling,
    feedback,
    onAskCancel,
    onConfirmCancel,
    onDismiss,
}) => {
    const summary = load.kind === "ready" ? describeSubscription(load.status) : null;
    const until = load.kind === "ready" ? formatRuDate(load.status.activeUntil) : null;

    return (
        <section className={styles.section} aria-labelledby="account-subscription">
            <h2 id="account-subscription">Подписка</h2>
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
                    {summary.canCancel ? (
                        <button className={styles.secondary} onClick={onAskCancel} type="button">
                            Отменить автопродление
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
            <Dialog
                actions={
                    <>
                        <button
                            data-variant="primary"
                            disabled={cancelling}
                            onClick={onConfirmCancel}
                            type="button"
                        >
                            {cancelling ? "Отменяем…" : "Отменить автопродление"}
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
                title="Отменить автопродление?"
            >
                <p>
                    {until
                        ? `Подписка останется активной до ${until} Новых списаний не будет.`
                        : "Новых списаний не будет."}
                </p>
            </Dialog>
        </section>
    );
};

/** The «Своя комната» subscription: end date, auto-renewal and its cancellation. */
const SubscriptionSection: React.FC = () => {
    const [load, setLoad] = useState<Load>({ kind: "loading" });
    const [confirmOpen, setConfirmOpen] = useState(false);
    const [cancelling, setCancelling] = useState(false);
    const [feedback, setFeedback] = useState<SubscriptionSectionViewProps["feedback"]>(null);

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

    const confirmCancel = async () => {
        setCancelling(true);
        setFeedback(null);
        try {
            await cancelAutoRenew();
            setLoad((current) =>
                current.kind === "ready"
                    ? { kind: "ready", status: { ...current.status, autoRenew: false } }
                    : current,
            );
            setFeedback({ kind: "success", text: "Автопродление отменено." });
        } catch (caught) {
            setFeedback({
                kind: "error",
                text: errorText(caught, "Не удалось отменить автопродление. Попробуйте ещё раз."),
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
