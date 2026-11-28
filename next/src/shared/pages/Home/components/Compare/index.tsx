import React from "react";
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

const US: Offer = {
    id: "us",
    price: "От 790 руб. за дизайн-проект",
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
                    <RubleIcon className={styles.icon} />
                    <span className={styles.visuallyHidden}>Стоимость</span>
                </dt>
                <dd>{offer.price}</dd>
            </div>
            <div className={styles.term}>
                <dt>
                    <ClockIcon className={styles.icon} />
                    <span className={styles.visuallyHidden}>Срок</span>
                </dt>
                <dd>{offer.time}</dd>
            </div>
            <div className={styles.term}>
                <dt>
                    <PlusIcon className={styles.icon} />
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

/** Screen four: the price and time of a 15 m² room with us and with a studio. */
const Compare: React.FC = () => (
    <section aria-labelledby="compare-title" className={styles.compare} id="compare">
        <div className={styles.slide}>
            <h2 className={styles.visuallyHidden} id="compare-title">
                Дизайн-проект с StyleFinder и в дизайн-студии
            </h2>
            <div aria-hidden="true" className={styles.creamField} />

            <div className={styles.us}>
                <h3 className={styles.usTitle}>Мы</h3>
                <div className={styles.usBody}>
                    <Terms offer={US} />
                </div>
            </div>

            <Lettering as="p" className={styles.room} text="Для комнаты 15 м²">
                <Line>
                    <Big scale={1.44}>К</Big>омната
                </Line>
                <Line>15 м²</Line>
            </Lettering>

            <div className={styles.studio}>
                <h3 className={styles.studioTitle}>
                    Дизайн
                    <br />
                    -студия
                </h3>
                <div className={styles.studioBody}>
                    <Terms offer={STUDIO} />
                </div>
            </div>
        </div>
    </section>
);

export default Compare;
