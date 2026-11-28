import Image from "next/image";
import Link from "next/link";
import React from "react";
import { Big, Lettering, Line } from "../../Lettering";
import { landingImages } from "../../landing-images";
import LandingNav from "../LandingNav";
import styles from "./index.module.scss";

const { bunny, logo } = landingImages;

/** First screen: the bunny on marble, four promises, the test and the logo. */
const Hero: React.FC = () => (
    <section aria-labelledby="hero-title" className={styles.hero}>
        <div className={styles.slide}>
            <div aria-hidden="true" className={styles.stage}>
                <div className={styles.marble} />
                <Image
                    alt=""
                    className={styles.bunny}
                    height={bunny.height}
                    priority
                    sizes="(min-width: 1180px) 47vw, 78vw"
                    src={bunny.src}
                    width={bunny.width}
                />
            </div>

            <LandingNav className={styles.nav} />

            <h1 className={styles.logo} id="hero-title">
                <Image
                    alt="StyleFinder"
                    className={styles.logoImage}
                    height={logo.height}
                    priority
                    sizes="(min-width: 1180px) 70vw, 92vw"
                    src={logo.src}
                    width={logo.width}
                />
                <span className={styles.visuallyHidden}>
                    {" "}
                    — дизайн-проект комнаты: стиль интерьера и планировка мебели
                </span>
            </h1>

            <ul className={styles.claims}>
                <li className={`${styles.claim} ${styles.repair}`}>
                    <Lettering text="Косметический ремонт">
                        <Line>
                            <Big scale={2.69}>К</Big>осметический
                        </Line>
                        <Line className={styles.indent}>ремонт</Line>
                    </Lettering>
                </li>
                <li className={`${styles.claim} ${styles.fast}`}>
                    <Lettering text="Реально: дизайн-проект за 15 минут">
                        <Line>
                            <Big>Р</Big>еально
                        </Line>
                        <Line>Дизайн-проект</Line>
                        <Line>За 15 минут</Line>
                    </Lettering>
                </li>
            </ul>

            {/* Between the two pairs, as in the comp; on a phone it stays on the first screen. */}
            <Link className={styles.cta} href="/test">
                Начать тестирование
            </Link>

            <ul className={`${styles.claims} ${styles.claimsAfter}`}>
                <li className={`${styles.claim} ${styles.style}`}>
                    <Lettering text="Оригинальный подбор стиля интерьера">
                        <Line>
                            <Big>О</Big>ригинальный
                        </Line>
                        <Line className={styles.indent}>подбор стиля</Line>
                        <Line className={styles.indent}>интерьера</Line>
                    </Lettering>
                </li>
                <li className={`${styles.claim} ${styles.layout}`}>
                    <Lettering text="Логичная планировка мебели">
                        <Line>
                            <Big>Л</Big>огичная
                        </Line>
                        <Line className={styles.planning}>
                            п<Big>Л</Big>анировка
                        </Line>
                        <Line>мебели</Line>
                    </Lettering>
                </li>
            </ul>
        </div>
    </section>
);

export default Hero;
