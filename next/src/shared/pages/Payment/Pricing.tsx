import Head from "next/head";
import Link from "next/link";
import React, { useEffect, useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { useAuthModal } from "@/contexts/AuthModalContext";
import Footer from "@/shared/components/Footer";
import Navigation from "@/shared/components/Navigation";
import CheckoutDialog, { extensionNote } from "@/shared/lib/payments/CheckoutDialog";
import { getSubscription, loadProducts, type SubscriptionStatus } from "@/shared/lib/payments/api";
import {
    FALLBACK_PRODUCTS,
    findProduct,
    type PaymentProduct,
    type PaymentProductId,
} from "@/shared/lib/payments/products";
import { canExtendSubscription, formatRuDate, paymentsAvailable } from "./payment-flow";
import styles from "./Pricing.module.scss";

const FREE_FEATURES = [
    "Готовая комната 4,2 × 3,6 м с дверью, окном и батареей",
    "Расстановка мебели и варианты планировки",
    "План с мебелью в PDF",
];

const SUBSCRIPTION_FEATURES = [
    "Своя комната: стены, двери и окна по вашим размерам",
    "Комната по размерам и ввод координат",
    "Открытие файлов чертежа",
    "Всё, что есть в учебной комнате",
];

const DESIGNER_FEATURES = [
    "Специалист доработает расстановку мебели в вашем плане",
    "Подберёт мебель для покупки в выбранном сегменте: эконом, средний или премиум",
    "Свяжется с вами по телефону или в Telegram",
];

export interface PricingViewProps {
    products: readonly PaymentProduct[];
    /** Payments are switched on for this build. */
    enabled: boolean;
    subscription: SubscriptionStatus | null;
    onBuy: (id: PaymentProductId) => void;
}

/**
 * How the subscription renews, as the checkout will sell it: with monthly
 * auto-debit once Robokassa allows it, otherwise as a month's access with a
 * reminder. Unknown (a guest, or no answer yet) promises neither.
 */
export const renewalNote = (recurringAvailable: boolean | undefined): string =>
    recurringAvailable === true
        ? "Подписка продлевается автоматически каждый месяц. Отменить автопродление можно в любой момент в личном кабинете, доступ сохранится до конца оплаченного месяца."
        : recurringAvailable === false
          ? "Доступ на месяц без автосписания. За 3 дня до окончания напомним на почту, чтобы вы могли продлить."
          : "Оплачивается помесячно. Как продлевается подписка, покажем при оформлении.";

const Features: React.FC<{ items: string[] }> = ({ items }) => (
    <ul className={styles.features}>
        {items.map((item) => (
            <li key={item}>{item}</li>
        ))}
    </ul>
);

const Soon: React.FC = () => <p className={styles.soon}>Оплата на сайте скоро откроется.</p>;

export const PricingView: React.FC<PricingViewProps> = ({
    products,
    enabled,
    subscription,
    onBuy,
}) => {
    const monthly = findProduct(products, "subscription_month");
    const designer = findProduct(products, "designer_service");
    const activeUntil = subscription?.active ? formatRuDate(subscription.activeUntil) : null;

    return (
        <>
            <header className={styles.header}>
                <h1>Тарифы</h1>
                <p className={styles.lead}>
                    {enabled
                        ? "Планировщик бесплатен на учебной комнате. Свою комнату и помощь специалиста можно оплатить."
                        : "Сейчас все возможности планировщика бесплатны, включая свою комнату. Оплата на сайте скоро откроется — ниже цены, которые будут действовать."}
                </p>
            </header>

            <ul className={styles.plans}>
                <li className={styles.plan}>
                    <h2 id="plan-free">Учебная комната</h2>
                    <p className={styles.price}>Бесплатно</p>
                    <Features items={FREE_FEATURES} />
                    <div className={styles.action}>
                        <Link className={styles.secondary} href="/planner">
                            Открыть планировщик
                        </Link>
                    </div>
                </li>

                <li className={`${styles.plan} ${styles.featured}`}>
                    <h2 id="plan-month">{monthly.title}</h2>
                    <p className={styles.price}>
                        {monthly.priceRub} ₽ <span className={styles.period}>в месяц</span>
                    </p>
                    <Features items={SUBSCRIPTION_FEATURES} />
                    {enabled ? (
                        <p className={styles.note}>
                            {renewalNote(subscription?.recurringAvailable)}
                        </p>
                    ) : null}
                    <div className={styles.action}>
                        {!enabled ? (
                            <Soon />
                        ) : activeUntil ? (
                            <div className={styles.running}>
                                <p className={styles.active}>
                                    Подписка активна до {activeUntil}{" "}
                                    <Link href="/account">Личный кабинет</Link>
                                </p>
                                {subscription && canExtendSubscription(subscription) ? (
                                    <>
                                        <p className={styles.note}>
                                            {extensionNote(subscription.recurringAvailable)}
                                        </p>
                                        <button
                                            className={styles.primary}
                                            onClick={() => onBuy("subscription_month")}
                                            type="button"
                                        >
                                            Продлить на месяц
                                        </button>
                                    </>
                                ) : null}
                            </div>
                        ) : (
                            <button
                                className={styles.primary}
                                onClick={() => onBuy("subscription_month")}
                                type="button"
                            >
                                Оформить подписку
                            </button>
                        )}
                    </div>
                </li>

                <li className={styles.plan}>
                    <h2 id="plan-designer">{designer.title}</h2>
                    <p className={styles.price}>
                        {designer.priceRub} ₽ <span className={styles.period}>разово</span>
                    </p>
                    <Features items={DESIGNER_FEATURES} />
                    <div className={styles.action}>
                        {enabled ? (
                            <button
                                className={styles.primary}
                                onClick={() => onBuy("designer_service")}
                                type="button"
                            >
                                Заказать доработку
                            </button>
                        ) : (
                            <Soon />
                        )}
                    </div>
                </li>
            </ul>

            <p className={styles.terms}>
                Оплату принимает платёжный сервис{" "}
                <a href="https://robokassa.com/" rel="noopener noreferrer" target="_blank">
                    Robokassa (ООО «Робокасса»)
                </a>
                . После нажатия «Оплатить» вы перейдёте на страницу Робокассы и выберете там способ
                оплаты. Данные карты вы вводите только на ней: мы их не получаем и не храним. Чек
                придёт на почту. Условия — в <Link href="/offer">публичной оферте</Link> и{" "}
                <Link href="/refund">условиях возврата</Link>.
            </p>
        </>
    );
};

const Pricing: React.FC = () => {
    const { user } = useAuth();
    const { openAuthModal } = useAuthModal();
    const [products, setProducts] = useState<readonly PaymentProduct[]>(FALLBACK_PRODUCTS);
    const [subscription, setSubscription] = useState<SubscriptionStatus | null>(null);
    // Whether checkout asks for auto-debit; null until the server answers.
    const [recurringAvailable, setRecurringAvailable] = useState<boolean | null>(null);
    const [checkout, setCheckout] = useState<PaymentProductId | null>(null);
    const signedIn = Boolean(user);

    useEffect(() => {
        // With payments off the built-in prices are shown and no request is made.
        if (!paymentsAvailable) return;
        const controller = new AbortController();
        loadProducts(controller.signal)
            .then(setProducts)
            .catch(() => undefined);
        return () => controller.abort();
    }, []);

    useEffect(() => {
        setSubscription(null);
        setRecurringAvailable(null);
        if (!paymentsAvailable || !signedIn) return;
        const controller = new AbortController();
        getSubscription(controller.signal)
            .then((status) => {
                setSubscription(status);
                setRecurringAvailable(status.recurringAvailable === true);
            })
            .catch(() => {
                if (!controller.signal.aborted) setRecurringAvailable(false);
            });
        return () => controller.abort();
    }, [signedIn]);

    const buy = (id: PaymentProductId) => {
        if (!signedIn) {
            openAuthModal();
            return;
        }
        setCheckout(id);
    };

    return (
        <div className={styles.page}>
            <Head>
                <title>Тарифы · StilFanya</title>
                <meta
                    name="description"
                    content="Цены StilFanya: бесплатная учебная комната, подписка «Своя комната» и доработка плана профессионалом."
                />
            </Head>
            <Navigation />
            <main id="main-content" className={styles.main} tabIndex={-1}>
                <div className={styles.container}>
                    <PricingView
                        enabled={paymentsAvailable}
                        onBuy={buy}
                        products={products}
                        subscription={subscription}
                    />
                </div>
            </main>
            <Footer />
            {checkout ? (
                <CheckoutDialog
                    extending={
                        checkout === "subscription_month" && canExtendSubscription(subscription)
                    }
                    onClose={() => setCheckout(null)}
                    open
                    product={findProduct(products, checkout)}
                    recurringAvailable={recurringAvailable}
                />
            ) : null}
        </div>
    );
};

export default Pricing;
