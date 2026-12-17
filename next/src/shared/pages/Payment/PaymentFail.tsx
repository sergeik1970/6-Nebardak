import Link from "next/link";
import { useRouter } from "next/router";
import React, { useEffect, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { getOrder } from "@/shared/lib/payments/api";
import { LEGAL_OPERATOR } from "@/shared/legal/operator";
import AuthPageShell from "../Auth/AuthPageShell";
import { paymentsAvailable, readInvId } from "./payment-flow";
import { useCleanPaymentUrl } from "./useCleanPaymentUrl";
import styles from "../Auth/auth-page.module.scss";

export interface PaymentFailViewProps {
    invId: number | null;
    /** The server already recorded this order as paid (a late ResultURL won the race). */
    paidAfterAll: boolean;
}

export const PaymentFailView: React.FC<PaymentFailViewProps> = ({ invId, paidAfterAll }) => {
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
    const [paidAfterAll, setPaidAfterAll] = useState(false);
    const invId = router.isReady ? readInvId(router.query) : undefined;
    const signedIn = Boolean(user);

    useCleanPaymentUrl(invId);

    useEffect(() => {
        if (!paymentsAvailable || !invId || isLoading || !signedIn) return;
        const controller = new AbortController();
        getOrder(invId, controller.signal)
            .then((order) => setPaidAfterAll(order.status === "paid"))
            // The failure copy is already on screen; nothing else to say.
            .catch(() => undefined);
        return () => controller.abort();
    }, [invId, isLoading, signedIn]);

    return (
        <AuthPageShell title="Оплата не завершена" eyebrow="Оплата" heading="Оплата не завершена">
            <div aria-live="polite">
                <PaymentFailView invId={invId ?? null} paidAfterAll={paidAfterAll} />
            </div>
        </AuthPageShell>
    );
};

export default PaymentFail;
