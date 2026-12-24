import React from "react";
import Link from "next/link";
import Image from "next/image";
import { LEGAL_SELLER } from "@/shared/legal/payment-terms";
import { BRAND_NAME, BrandLogo } from "../BrandLogo";
import styles from "./index.module.scss";

const Footer: React.FC = () => {
    return (
        <footer id="contacts" className={styles.footer}>
            <div className={styles["footer-container"]}>
                <div className={styles["footer-content"]}>
                    {/* Левая колонка - основная информация */}
                    <div className={styles["footer-main"]}>
                        <Link href="/" className={styles["footer-title"]}>
                            <BrandLogo className={styles["footer-mark"]} layout="symbol" />
                            {BRAND_NAME}
                        </Link>

                        <address
                            aria-label={`Контакты ${BRAND_NAME}`}
                            className={styles["footer-contacts"]}
                        >
                            <a
                                aria-label={`Написать ${BRAND_NAME} в Telegram, откроется в новой вкладке`}
                                className={styles["contact-item"]}
                                href="https://t.me/Keltiel"
                                target="_blank"
                                rel="noopener noreferrer"
                            >
                                <div className={styles["contact-icon"]}>
                                    <Image
                                        src="/images/Home/tg-logo.d425a67811d3.jpg"
                                        alt=""
                                        width={40}
                                        height={40}
                                        quality={75}
                                        className={styles["contact-icon-img"]}
                                    />
                                </div>
                                <span className={styles["contact-text"]}>@Keltiel</span>
                            </a>

                            <a
                                aria-label={`Позвонить в ${BRAND_NAME} по номеру +7 905 150-52-04`}
                                className={styles["contact-item"]}
                                href="tel:+79051505204"
                            >
                                <div className={styles["contact-icon"]}>
                                    <Image
                                        src="/images/Home/phone-logo.a2f42632fbd6.jpg"
                                        alt=""
                                        width={40}
                                        height={40}
                                        quality={75}
                                        className={styles["contact-icon-img"]}
                                    />
                                </div>
                                <span className={styles["contact-text"]}>+7 905 150 52 04</span>
                            </a>
                        </address>
                    </div>

                    {/* Правая колонка - навигация (показывается только на планшетах и больше) */}
                    <div className={styles["footer-navigation"]}>
                        <nav aria-label="Навигация в подвале" className={styles["footer-nav"]}>
                            <Link href="/" className={styles["footer-nav-link"]}>
                                Главная
                            </Link>
                            <Link href="/#about" className={styles["footer-nav-link"]}>
                                О нас
                            </Link>
                            <Link href="/test" className={styles["footer-nav-link"]}>
                                Тест
                            </Link>
                        </nav>
                    </div>
                </div>
                {/* Always visible: 152-ФЗ requires the policy to be freely accessible, and the
                    payment service requires prices, the offer and refund terms on every page. */}
                <p className={styles["footer-legal"]}>
                    <Link href="/pricing">Тарифы</Link>
                    <Link href="/offer">Публичная оферта</Link>
                    <Link href="/refund">Условия возврата</Link>
                    <Link href="/privacy">Политика обработки персональных данных</Link>
                    <Link href="/consent">Согласие на обработку данных</Link>
                    <Link href="/analytics-consent">Согласие на веб-аналитику</Link>
                </p>
                {/* Robokassa's moderation looks for the seller's details in the footer. */}
                <p className={styles["footer-seller"]}>
                    {LEGAL_SELLER.fullName}, ИНН {LEGAL_SELLER.inn}, ОГРН {LEGAL_SELLER.ogrn}.
                    Адрес: {LEGAL_SELLER.legalAddress}. Электронная почта:{" "}
                    <a href={`mailto:${LEGAL_SELLER.email}`}>{LEGAL_SELLER.email}</a>
                </p>
            </div>
        </footer>
    );
};

export default Footer;
