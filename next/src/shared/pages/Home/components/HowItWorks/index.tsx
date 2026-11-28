import Image from "next/image";
import Link from "next/link";
import React from "react";
import { Big, Lettering, Line } from "../../Lettering";
import { landingImages } from "../../landing-images";
import styles from "./index.module.scss";

const { swatches, bed, plan, interior, arrow } = landingImages;

/** A step's big figure; the list itself carries the number for screen readers. */
const Figure: React.FC<{ n: number; className: string }> = ({ n, className }) => (
    <span aria-hidden="true" className={`${styles.figure} ${className}`}>
        {n}
    </span>
);

/** The comp's «Перейти» ring; the hidden words name where it leads. */
const Go: React.FC<{ href: string; to: string; className: string }> = ({ href, to, className }) => (
    <Link className={`${styles.go} ${className}`} href={href}>
        Перейти<span className={styles.visuallyHidden}> {to}</span>
    </Link>
);

/** Screens two and three: what the app does, in six steps. */
const HowItWorks: React.FC = () => (
    <section aria-labelledby="how-title" className={styles.how} id="how">
        <div className={styles.slideA}>
            <svg
                aria-hidden="true"
                className={styles.blob}
                preserveAspectRatio="none"
                viewBox="0 0 1400 788"
            >
                <path d="M560 112C500 118 470 175 515 232C560 290 700 300 785 385C865 465 855 565 905 640C960 720 1160 725 1400 700L1400 72C1180 58 880 108 560 112Z" />
            </svg>

            <Lettering
                as="h2"
                className={styles.headline}
                id="how-title"
                text="Приложение, которое создаёт твой дизайн интерьера за 6 минут"
            >
                <Line>
                    <Big scale={1.42}>П</Big>риложение, которое
                </Line>
                <Line>
                    создает <span className={styles.yours}>твой</span> дизайн
                </Line>
                <Line>интерьера за</Line>
                <span className={styles.time}>
                    <Line>6</Line>
                    <Line>минут</Line>
                </span>
            </Lettering>

            <ol className={styles.steps}>
                <li className={styles.step1}>
                    <Figure className={styles.figure1} n={1} />
                    <p className={styles.text1}>
                        определяем стиль,
                        <br /> который тебе
                        <br /> подходит
                    </p>
                    <Image
                        alt=""
                        className={styles.swatches}
                        height={swatches.height}
                        sizes="(min-width: 1180px) 13vw, 44vw"
                        src={swatches.src}
                        width={swatches.width}
                    />
                    <Go className={styles.go1} href="/test" to="к тесту стиля" />
                </li>
                <li className={styles.step2}>
                    <Figure className={styles.figure2} n={2} />
                    <p className={styles.text2}>
                        какие вещи ты реально
                        <br /> используешь,
                        <br /> анализируем привычки
                    </p>
                    <Image
                        alt=""
                        className={styles.bed}
                        height={bed.height}
                        sizes="(min-width: 1180px) 15vw, 50vw"
                        src={bed.src}
                        width={bed.width}
                    />
                    <Go className={styles.go2} href="/questionnaire" to="к анкете о вещах" />
                </li>
            </ol>
        </div>

        <div className={styles.slideB}>
            <svg
                aria-hidden="true"
                className={styles.blob}
                preserveAspectRatio="none"
                viewBox="0 0 1400 788"
            >
                <path d="M0 215C80 160 190 128 282 150C345 165 352 232 346 302C340 382 362 470 422 530C472 576 562 571 642 520C722 469 762 380 842 320C922 260 1042 250 1092 300C1132 340 1122 420 1182 455C1252 495 1332 470 1400 440L1400 788L0 788Z" />
            </svg>

            <ol className={`${styles.steps} ${styles.marbleBand}`} start={3}>
                <li className={styles.step3}>
                    <Figure className={styles.figure3} n={3} />
                    <p className={styles.text3}>
                        нарисуй твою комнату,
                        <br /> мы расставим мебель
                        <br /> сами
                    </p>
                    <Go className={styles.go3} href="/planner" to="в планировщик комнаты" />
                    <Image
                        alt="Пример плана спальни с расставленной мебелью"
                        className={styles.plan}
                        height={plan.height}
                        sizes="(min-width: 1180px) 21vw, 80vw"
                        src={plan.src}
                        width={plan.width}
                    />
                </li>
                <li className={styles.step4}>
                    <Figure className={styles.figure4} n={4} />
                    <Lettering
                        as="p"
                        className={styles.text4}
                        text="Фото твоего будущего дизайна с реальной мебелью"
                    >
                        <Line>
                            <Big scale={1.43}>Ф</Big>ото твоего будущего
                        </Line>
                        <Line>дизайна с реальной мебелью</Line>
                    </Lettering>
                    <Image
                        alt="Пример будущего интерьера: гостиная с диваном на поддонах и живой стеной"
                        className={styles.interior}
                        height={interior.height}
                        sizes="(min-width: 1180px) 19vw, 64vw"
                        src={interior.src}
                        width={interior.width}
                    />
                </li>
            </ol>

            <ol className={`${styles.steps} ${styles.orangeBand}`} start={5}>
                <li className={styles.step5}>
                    <Figure className={styles.figure5} n={5} />
                    <Lettering
                        as="p"
                        className={styles.text5}
                        text="Таблица со всеми ссылками на товары и материалы"
                    >
                        <Line>
                            <Big scale={1.43}>Т</Big>аблица со
                        </Line>
                        <Line>всеми</Line>
                        <Line>ссылками на</Line>
                        <Line>товары и</Line>
                        <Line>материалы</Line>
                    </Lettering>
                    <Image
                        alt=""
                        className={styles.arrow}
                        height={arrow.height}
                        sizes="(min-width: 1180px) 7vw, 18vw"
                        src={arrow.src}
                        width={arrow.width}
                    />
                </li>
                <li className={styles.step6}>
                    <Figure className={styles.figure6} n={6} />
                    <Lettering
                        as="p"
                        className={styles.text6}
                        text="Таблица с этапами ремонта, от сроков до напоминаний заказать нужную мебель"
                    >
                        <Line>
                            <Big scale={1.43}>Т</Big>аблица с этапами
                        </Line>
                        <Line>ремонта, от сроков, до</Line>
                        <Line>напоминаний заказать</Line>
                        <Line>нужную мебель</Line>
                    </Lettering>
                </li>
            </ol>
        </div>
    </section>
);

export default HowItWorks;
