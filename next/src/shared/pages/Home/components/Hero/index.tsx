import Image from "next/image";
import Link from "next/link";
import React from "react";
import { BRAND_NAME, BrandLogo } from "@/shared/components/BrandLogo";
import { Big, Lettering, Line } from "../../Lettering";
import { landingImages } from "../../landing-images";
import LandingNav from "../LandingNav";
import styles from "./index.module.scss";

const { bunny } = landingImages;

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

            {/* The drawing is named by its title; the hidden words finish the heading. */}
            <h1 className={styles.logo} id="hero-title">
                <BrandLogo className={styles.logoImage} layout="horizontal" title={BRAND_NAME} />
                <span className={styles.visuallyHidden}>
                    {" "}
                    — дизайн-проект комнаты: стиль интерьера и планировка мебели
                </span>
            </h1>

            <ul className={styles.claims}>
                <li className={`${styles.claim} ${styles.repair}`}>
                    <Lettering text="Косметический ремонт">
                        <Line>
                            <Big className={styles.initial} scale={2.7}>
                                К
                            </Big>
                            осметический
                        </Line>
                        <Line>ремонт</Line>
                    </Lettering>
                </li>
                <li className={`${styles.claim} ${styles.fast}`}>
                    <Lettering text="Реально: дизайн-проект за 15 минут">
                        <Line>
                            <Big className={styles.initial}>Р</Big>
                            <span className={styles.caps}>еально</span>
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
                            <Big className={styles.initial}>О</Big>
                            <span className={styles.caps}>ригинальный</span>
                        </Line>
                        <Line>подбор стиля</Line>
                        <Line>интерьера</Line>
                    </Lettering>
                </li>
                <li className={`${styles.claim} ${styles.layout}`}>
                    <Lettering text="Логичная планировка мебели">
                        <Line>
                            <Big className={styles.initial}>Л</Big>
                            <span className={styles.caps}>огичная</span>
                        </Line>
                        <Line className={styles.planning}>
                            п<Big className={styles.initial}>Л</Big>анировка
                        </Line>
                        <Line className={styles.lastLine}>мебели</Line>
                    </Lettering>
                </li>
            </ul>
        </div>
    </section>
);

export default Hero;
