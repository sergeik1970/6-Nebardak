import Link from "next/link";
import { useRouter } from "next/router";
import React, { useEffect, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { useAuthModal } from "@/contexts/AuthModalContext";
import { useHydrated } from "@/shared/hooks/useHydrated";
import { getOrder, type PaymentOrder } from "@/shared/lib/payments/api";
import { LEGAL_OPERATOR } from "@/shared/legal/operator";
import AuthPageShell from "../Auth/AuthPageShell";
import { DoNotPayAgain } from "./OrderNotes";
import { ANSWER_TIMEOUT_MS, orderErrorMessage, paymentsAvailable, readInvId } from "./payment-flow";
import { useCleanPaymentUrl } from "./useCleanPaymentUrl";
import styles from "../Auth/auth-page.module.scss";

export interface PaymentFailViewProps {
    invId: number | null;
    /** The session or the server's first answer is still on its way. */
    checking?: boolean;
    /** The server already recorded this order as paid (a late ResultURL won the race). */
    paidAfterAll: boolean;
    /**
     * Set when the server could not be asked about this order, so the page
     * must not claim that no money was taken: the reason and the way out.
     */
    unknown?: { message: string; action: string; onAction: () => void } | null;
}

export const PaymentFailView: React.FC<PaymentFailViewProps> = ({
    invId,
    checking = false,
    paidAfterAll,
    unknown = null,
}) => {
    if (paidAfterAll && invId !== null) {
        return (
            <>
                <p className={`${styles.status} ${styles.success}`}>
                    Похоже, оплата всё-таки прошла.
                </p>
                <div className={styles.actions}>
                    <Link
                        className={styles.primary}
                        href={{ pathname: "/payment/success", query: { InvId: String(invId) } }}
                    >
                        Открыть заказ
                    </Link>
                </div>
            </>
        );
    }
    if (unknown) {
        return (
            <>
                <p className={`${styles.status} ${styles.error}`} role="alert">
                    {unknown.message}
                </p>
                <DoNotPayAgain invId={invId} />
                <div className={styles.actions}>
                    <button className={styles.primary} onClick={unknown.onAction} type="button">
                        {unknown.action}
                    </button>
                    <Link className={styles.secondary} href="/planner">
                        Вернуться в планировщик
                    </Link>
                </div>
            </>
        );
    }
    if (checking) {
        return (
            <>
                <p className={styles.text}>Проверяем заказ…</p>
                {invId !== null ? <DoNotPayAgain invId={invId} /> : null}
            </>
        );
    }
    return (
        <>
            <p className={`${styles.status} ${styles.error}`} role="alert">
                Оплата не прошла, деньги не списаны.
            </p>
            <p className={styles.text}>
                Попробуйте ещё раз — можно выбрать другую карту или способ оплаты. Если банк
                временно заблокировал сумму, она вернётся автоматически.
            </p>
            <div className={styles.actions}>
                <Link className={styles.primary} href="/pricing">
                    Попробовать ещё раз
                </Link>
                <Link className={styles.secondary} href="/planner">
                    Вернуться в планировщик
                </Link>
            </div>
            <p className={`${styles.hint} ${styles.followUp}`}>
                Если деньги всё же списались, напишите на {LEGAL_OPERATOR.email}
                {invId !== null ? ` и укажите номер заказа ${invId}` : ""}.
            </p>
        </>
    );
};

/** Robokassa's FailURL: the person cancelled or the bank declined the payment. */
const PaymentFail: React.FC = () => {
    const router = useRouter();
    const { user, isLoading } = useAuth();
    const { openAuthModal } = useAuthModal();
    const [order, setOrder] = useState<PaymentOrder | null>(null);
    const [readError, setReadError] = useState("");
    const [rechecking, setRechecking] = useState(false);
    const [attempt, setAttempt] = useState(0);
    // The router is ready at once when nothing follows "?", which the prerendered
    // page cannot know: the first render must not say more than that page does.
    const hydrated = useHydrated();
    const invId = hydrated && router.isReady ? readInvId(router.query) : undefined;
    const signedIn = Boolean(user);
    // Until the address is read (undefined) nothing is known either.
    const waiting =
        paymentsAvailable &&
        invId !== null &&
        !order &&
        (isLoading || signedIn) &&
        (!readError || rechecking);

    useCleanPaymentUrl(invId);

    useEffect(() => {
        if (!paymentsAvailable || !invId) return;
        // Asked again while the session still hangs, the server reads the cookie itself.
        if (isLoading ? attempt === 0 : !signedIn) return;
        const controller = new AbortController();
        getOrder(invId, controller.signal)
            .then((answer) => {
                // "pending" is the usual answer here: the server hears nothing
                // about a cancelled payment, and Robokassa already said it failed.
                setOrder(answer);
                setReadError("");
            })
            .catch((error: unknown) => {
                if (!controller.signal.aborted) setReadError(orderErrorMessage(error));
            })
            .finally(() => {
                if (!controller.signal.aborted) setRechecking(false);
            });
        return () => controller.abort();
    }, [invId, isLoading, signedIn, attempt]);

    // One clock for the session and the order; a late answer is still accepted.
    useEffect(() => {
        if (!waiting) return;
        const timer = setTimeout(() => {
            setReadError(orderErrorMessage(null));
            setRechecking(false);
        }, ANSWER_TIMEOUT_MS);
        return () => clearTimeout(timer);
    }, [waiting]);

    let unknown: PaymentFailViewProps["unknown"] = null;
    if (paymentsAvailable && invId) {
        if (!isLoading && !signedIn) {
            unknown = {
                message:
                    "Войдите в аккаунт, с которого оплачивали заказ, чтобы увидеть его состояние.",
                action: "Войти",
                onAction: openAuthModal,
            };
        } else if (readError) {
            unknown = {
                message: readError,
                action: rechecking ? "Проверяем…" : "Проверить ещё раз",
                onAction: () => {
                    setRechecking(true);
                    setAttempt((value) => value + 1);
                },
            };
        }
    }

    return (
        <AuthPageShell title="Оплата не завершена" eyebrow="Оплата" heading="Оплата не завершена">
            <div aria-live="polite">
                <PaymentFailView
                    checking={waiting}
                    invId={invId ?? null}
                    paidAfterAll={order?.status === "paid"}
                    unknown={unknown}
                />
            </div>
        </AuthPageShell>
    );
};

export default PaymentFail;
