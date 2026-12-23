import Link from "next/link";
import { useRouter } from "next/router";
import React, { useEffect, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { useAuthModal } from "@/contexts/AuthModalContext";
import { getSubscription, type PaymentOrder } from "@/shared/lib/payments/api";
import AuthPageShell from "../Auth/AuthPageShell";
import DesignerRequestForm from "./DesignerRequestForm";
import { DoNotPayAgain, SendPlanFile } from "./OrderNotes";
import {
    ANSWER_TIMEOUT_MS,
    formatRuDate,
    orderErrorMessage,
    paymentsAvailable,
    pollOrder,
    readInvId,
} from "./payment-flow";
import { useCleanPaymentUrl } from "./useCleanPaymentUrl";
import styles from "../Auth/auth-page.module.scss";

export type SuccessState =
    | { kind: "unavailable" }
    | { kind: "missing" }
    | { kind: "signin" }
    | { kind: "checking" }
    | { kind: "pending" }
    | { kind: "error"; message: string }
    | { kind: "done"; order: PaymentOrder; activeUntil: string | null };

export interface PaymentSuccessViewProps {
    state: SuccessState;
    /** The order in question; null until the address is read or when it names none. */
    invId: number | null;
    defaultName?: string;
    designerFormSent: boolean;
    onDesignerFormSent: () => void;
    onRetry: () => void;
    onSignIn: () => void;
}

const PlannerLink: React.FC = () => (
    // A full page load: the planner must read the session with the new subscription.
    // eslint-disable-next-line @next/next/no-html-link-for-pages
    <a className={styles.primary} href="/planner">
        Перейти в планировщик
    </a>
);

const PaidSubscription: React.FC<{ activeUntil: string | null }> = ({ activeUntil }) => {
    const until = formatRuDate(activeUntil);
    return (
        <>
            <p className={`${styles.status} ${styles.success}`}>
                {until
                    ? `Оплата прошла. Подписка «Своя комната» активна до ${until}`
                    : "Оплата прошла. Подписка «Своя комната» активна."}
            </p>
            <p className={styles.text}>
                Теперь в планировщике можно построить свою комнату: стены, двери, окна, комнату по
                размерам и файлы чертежа. Чек придёт на почту.
            </p>
            <div className={styles.actions}>
                <PlannerLink />
                <Link className={styles.secondary} href="/account">
                    Личный кабинет
                </Link>
            </div>
        </>
    );
};

const PaidDesignerService: React.FC<{
    order: PaymentOrder;
    defaultName?: string;
    sent: boolean;
    onSent: () => void;
}> = ({ order, defaultName, sent, onSent }) => {
    if (sent || !order.needsDesignerForm) {
        return (
            <>
                <p className={`${styles.status} ${styles.success}`}>
                    {sent
                        ? "Заявка отправлена. Специалист свяжется с вами в ближайшее время."
                        : `Заявка по заказу №${order.invId} уже у нас. Специалист свяжется с вами.`}
                </p>
                <SendPlanFile invId={order.invId} />
                <p className={styles.text}>Подтверждение и чек придут на почту.</p>
                <div className={styles.actions}>
                    <Link className={styles.primary} href="/planner">
                        Вернуться в планировщик
                    </Link>
                </div>
            </>
        );
    }
    return (
        <>
            <p className={`${styles.status} ${styles.success}`}>
                Оплата прошла. Заказ №{order.invId}: доработка плана профессионалом.
            </p>
            <p className={styles.text}>
                Ответьте на несколько вопросов — по ним специалист доработает расстановку и подберёт
                мебель.
            </p>
            <DesignerRequestForm defaultName={defaultName} invId={order.invId} onSent={onSent} />
        </>
    );
};

export const PaymentSuccessView: React.FC<PaymentSuccessViewProps> = ({
    state,
    invId,
    defaultName,
    designerFormSent,
    onDesignerFormSent,
    onRetry,
    onSignIn,
}) => {
    switch (state.kind) {
        case "unavailable":
            return (
                <>
                    <p className={styles.text}>
                        Оплата на сайте скоро откроется. Цены и условия уже можно посмотреть.
                    </p>
                    <div className={styles.actions}>
                        <Link className={styles.primary} href="/pricing">
                            Тарифы
                        </Link>
                    </div>
                </>
            );
        case "missing":
            return (
                <>
                    <p className={`${styles.status} ${styles.error}`} role="alert">
                        В ссылке нет номера заказа.
                    </p>
                    <p className={styles.text}>
                        Состояние подписки видно в личном кабинете, а подтверждение оплаты придёт на
                        почту.
                    </p>
                    <div className={styles.actions}>
                        <Link className={styles.primary} href="/account">
                            Личный кабинет
                        </Link>
                    </div>
                </>
            );
        case "signin":
            return (
                <>
                    <p className={styles.text}>
                        Войдите в аккаунт, с которого оплачивали заказ, чтобы увидеть его состояние.
                    </p>
                    <DoNotPayAgain invId={invId} />
                    <div className={styles.actions}>
                        <button className={styles.primary} onClick={onSignIn} type="button">
                            Войти
                        </button>
                    </div>
                </>
            );
        case "checking":
            return (
                <>
                    <p className={styles.text}>Проверяем оплату…</p>
                    {invId !== null ? <DoNotPayAgain invId={invId} /> : null}
                </>
            );
        case "pending":
            return (
                <>
                    <p className={styles.text}>
                        Платёж ещё обрабатывается. Обычно это занимает до минуты; когда он пройдёт,
                        на почту придёт чек.
                    </p>
                    <DoNotPayAgain invId={invId} />
                    <div className={styles.actions}>
                        <button className={styles.primary} onClick={onRetry} type="button">
                            Проверить ещё раз
                        </button>
                    </div>
                </>
            );
        case "error":
            return (
                <>
                    <p className={`${styles.status} ${styles.error}`} role="alert">
                        {state.message}
                    </p>
                    <DoNotPayAgain invId={invId} />
                    <div className={styles.actions}>
                        <button className={styles.primary} onClick={onRetry} type="button">
                            Проверить ещё раз
                        </button>
                    </div>
                </>
            );
        case "done": {
            const { order } = state;
            if (order.status !== "paid") {
                return (
                    <>
                        <p className={`${styles.status} ${styles.error}`} role="alert">
                            Оплата не прошла, деньги не списаны.
                        </p>
                        <div className={styles.actions}>
                            <Link className={styles.primary} href="/pricing">
                                Попробовать ещё раз
                            </Link>
                        </div>
                    </>
                );
            }
            return order.product === "subscription_month" ? (
                <PaidSubscription activeUntil={state.activeUntil} />
            ) : (
                <PaidDesignerService
                    defaultName={defaultName}
                    onSent={onDesignerFormSent}
                    order={order}
                    sent={designerFormSent}
                />
            );
        }
    }
};

/**
 * Robokassa's SuccessURL. It never grants anything itself: it only shows what
 * the server recorded after Robokassa's signed ResultURL call.
 */
const PaymentSuccess: React.FC = () => {
    const router = useRouter();
    const { user, isLoading } = useAuth();
    const { openAuthModal } = useAuthModal();
    const [state, setState] = useState<SuccessState>(
        paymentsAvailable ? { kind: "checking" } : { kind: "unavailable" },
    );
    const [designerFormSent, setDesignerFormSent] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const invId = router.isReady ? readInvId(router.query) : undefined;
    const signedIn = Boolean(user);

    useCleanPaymentUrl(invId);

    useEffect(() => {
        if (!paymentsAvailable || invId === undefined) return;
        // Asked again while the session still hangs, the server reads the cookie itself.
        if (isLoading && attempt === 0) return;
        if (invId === null) {
            setState({ kind: "missing" });
            return;
        }
        if (!isLoading && !signedIn) {
            setState({ kind: "signin" });
            return;
        }

        const controller = new AbortController();
        const { signal } = controller;
        setState({ kind: "checking" });
        pollOrder(invId, { signal })
            .then(async ({ order, settled }) => {
                if (!settled) {
                    setState({ kind: "pending" });
                    return;
                }
                let activeUntil: string | null = null;
                if (order.status === "paid" && order.product === "subscription_month") {
                    try {
                        activeUntil = (await getSubscription(signal)).activeUntil;
                    } catch (error) {
                        if (signal.aborted) throw error;
                    }
                }
                setState({ kind: "done", order, activeUntil });
            })
            .catch((error: unknown) => {
                if (signal.aborted) return;
                setState({ kind: "error", message: orderErrorMessage(error) });
            });
        return () => controller.abort();
    }, [invId, isLoading, signedIn, attempt]);

    // The session may hang too; a late answer still starts the check above.
    const sessionPending = paymentsAvailable && Boolean(invId) && isLoading && attempt === 0;
    useEffect(() => {
        if (!sessionPending) return;
        const timer = setTimeout(
            () => setState({ kind: "error", message: orderErrorMessage(null) }),
            ANSWER_TIMEOUT_MS,
        );
        return () => clearTimeout(timer);
    }, [sessionPending]);

    return (
        <AuthPageShell title="Оплата заказа" eyebrow="Оплата" heading="Оплата заказа">
            <div aria-live="polite">
                <PaymentSuccessView
                    defaultName={user?.name}
                    designerFormSent={designerFormSent}
                    invId={invId ?? null}
                    onDesignerFormSent={() => setDesignerFormSent(true)}
                    onRetry={() => setAttempt((value) => value + 1)}
                    onSignIn={openAuthModal}
                    state={state}
                />
            </div>
        </AuthPageShell>
    );
};

export default PaymentSuccess;
