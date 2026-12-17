import React from "react";
import { BRAND_NAME_RU } from "@/shared/components/BrandLogo";
import { isAuthEnabled, isPaymentsEnabled } from "@/shared/config/runtime";
import { SUBSCRIPTION_PRICE_RUB } from "@/shared/legal/payment-terms";
import { Big, Lettering, Line } from "../../Lettering";
import { ClockIcon, PlusIcon, RubleIcon } from "../../icons";
import styles from "./index.module.scss";

interface Offer {
    id: "us" | "studio";
    price: React.ReactNode;
    time: string;
    approach: string;
    gets: string[];
}

/** Our price line: the subscription once payments are on, today's line until then. */
export const usPrice = (paymentsOn: boolean): string =>
    paymentsOn ? `Подписка ${SUBSCRIPTION_PRICE_RUB} руб. в месяц` : "От 790 руб. за дизайн-проект";

const US: Offer = {
    id: "us",
    price: usPrice(isPaymentsEnabled && isAuthEnabled),
    time: "До 15 мин",
    approach: "Коробочный подход с учётом психологических особенностей и функций пространства.",
    gets: [
        "Индивидуальный подбор стиля интерьера",
        "Разбор используемой вами мебели",
        "План мебели",
        "Ссылки на реальную мебель",
        "Смета",
    ],
};

const STUDIO: Offer = {
    id: "studio",
    price: (
        <>
            От 90 000 руб. за дизайн-проект <span className={styles.nowrap}>(30 м²)</span>
        </>
    ),
    time: "До 1 месяца",
    approach: "Индивидуальный подход",
    gets: [
        "Разработка интерьера для конкретного заказчика",
        "План мебели",
        "Доп. планы работ по отделке",
        "Ссылки на реальную мебель",
        "Смета",
    ],
};

const Terms: React.FC<{ offer: Offer }> = ({ offer }) => (
    <>
        <dl className={styles.terms}>
            <div className={styles.term}>
                <dt>
                    <RubleIcon className={`${styles.icon} ${styles.ruble}`} />
                    <span className={styles.visuallyHidden}>Стоимость</span>
                </dt>
                <dd>{offer.price}</dd>
            </div>
            <div className={styles.term}>
                <dt>
                    <ClockIcon className={`${styles.icon} ${styles.clock}`} />
                    <span className={styles.visuallyHidden}>Срок</span>
                </dt>
                <dd>{offer.time}</dd>
            </div>
            <div className={styles.term}>
                <dt>
                    <PlusIcon className={`${styles.icon} ${styles.plus}`} />
                    <span className={styles.visuallyHidden}>Подход</span>
                </dt>
                <dd>{offer.approach}</dd>
            </div>
        </dl>
        <p className={styles.gets}>Получаете:</p>
        <ul className={styles.list}>
            {offer.gets.map((item) => (
                <li key={item}>{item}</li>
            ))}
        </ul>
    </>
);

/**
 * Screen four: a 15 m² room with us (orange on the cream circle) and with a
 * studio (white on the orange), the room's peach circle on the seam.
 */
const Compare: React.FC = () => (
    <section aria-labelledby="compare-title" className={styles.compare} id="compare">
        <div className={styles.slide}>
            <h2 className={styles.visuallyHidden} id="compare-title">
                Дизайн-проект: {BRAND_NAME_RU} и дизайн-студия
            </h2>
            <div aria-hidden="true" className={styles.creamField} />

            <div className={styles.us}>
                <h3 className={styles.usTitle}>{BRAND_NAME_RU}</h3>
                <div className={styles.usBody}>
                    <Terms offer={US} />
                </div>
            </div>

            <Lettering as="p" className={styles.room} text="Для комнаты 15 м²">
                <Line>
                    <Big className={styles.initial} scale={1.44}>
                        К
                    </Big>
                    омната
                </Line>
                <Line>15 м²</Line>
            </Lettering>

            <div className={styles.studio}>
                <Lettering as="h3" className={styles.studioTitle} text="Дизайн-студия">
                    <Line>Дизайн</Line>
                    <Line className={styles.dash}>-студия</Line>
                </Lettering>
                <div className={styles.studioBody}>
                    <Terms offer={STUDIO} />
                </div>
            </div>
        </div>
    </section>
);

export default Compare;
