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
                <path d="M1402 -2L1402 669L1394 669C1373 659.7 1350.5 646.5 1331 641C1315.4 636.6 1302.6 635 1287 635C1269 634.7 1250 635 1230 641C1204.4 649 1175 674.3 1148 685C1124.3 694.4 1099.7 702 1078 704C1060 706 1043.3 705 1027 701C1010.7 697 994.6 690.3 980 681C964.4 671 949 656.6 937 642C925 627.6 915 611.3 907 594C899 576 895 559.3 890 536C882.5 502 879 436.4 871 408C867 393 862.6 385.3 857 375C851.6 365 846 356.5 838 347C828 335 813 320 799 310C785.4 300.7 774.6 294.5 755 289C720.7 279.4 638 279 607 274C592.7 271.7 587.7 271.5 576 267C558.7 260.4 529.6 245.6 515 233C504 223.7 498.4 214.6 492 203C484.7 190 477.6 172.5 475 157C472.5 142 473 126 476 112C479 98.5 486 89 492 74C501 53 513.3 23.3 524 -2Z" />
            </svg>

            <Lettering
                as="h2"
                className={styles.headline}
                id="how-title"
                text="Приложение, которое создаёт твой дизайн интерьера за 6 минут"
            >
                <Line>
                    <Big className={styles.initial} scale={1.42}>
                        П
                    </Big>
                    риложение, которое
                </Line>
                <Line>
                    создает <span className={styles.yours}>твой</span> дизайн
                </Line>
                <Line>интерьера за</Line>
                <span className={styles.time}>
                    <Line className={styles.timeNumber}>6</Line>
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
                    <Go className={styles.go2} href="/questionnaire" to="к тесту о вещах" />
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
                <path d="M-2 300L5 302C18.7 305.3 31 311 46 312C63 313.4 84 312 101 308C117 304.5 128.6 298.5 146 291C171 280 211.4 256 236 247C252 241 265.5 238.4 277 237C285 236 290 236 298 237C310.3 239 329 243.3 343 251C358.4 259.4 375 273.4 386 287C396.3 299.6 403.5 314 409 329C414.5 344 416.7 357 419 376C422.4 405 416.3 458 422 486C425.7 504 433 516.3 439 529C444.3 540 449.7 550 456 558C461 564.6 467.4 570 473 574C477.7 577.5 481 580 487 582C495.7 585 510.7 587 521 588C529.4 588.7 536 589 544 588C553.4 586.6 563 583.6 574 579C588 573 601 567.4 621 553C665.5 520.6 779.5 399.3 818 369C832.5 357.6 839.6 353.3 850 348C859 343.5 866.7 340.3 876 338C886 335.5 899.5 333 909 334C916.6 335 923 337.3 929 341C935.3 345 940.3 350 946 357C954.5 368 964.6 386 972 402C979.6 418 982 438.3 991 453C999.7 467 1012.3 481 1025 489C1036.3 496.3 1049.7 499.7 1062 502C1073.7 504 1085 504 1097 503C1109.7 502 1122.3 500.3 1136 495C1154 488 1169 477.6 1193 461C1240.3 428.5 1327 355.7 1394 303L1402 296L1402 790L-2 790Z" />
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
                            <Big className={styles.initial} scale={1.43}>
                                Ф
                            </Big>
                            ото твоего будущего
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
                            <Big className={styles.initial} scale={1.43}>
                                Т
                            </Big>
                            аблица со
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
                            <Big className={styles.initial} scale={1.43}>
                                Т
                            </Big>
                            аблица с этапами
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
