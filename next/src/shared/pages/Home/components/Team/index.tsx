import Image from "next/image";
import React from "react";
import { Big, Lettering, Line } from "../../Lettering";
import { TeamArrow } from "../../icons";
import { landingImages } from "../../landing-images";
import styles from "./index.module.scss";

interface Member {
    id: string;
    first: string;
    last: string;
    photo: (typeof landingImages)[keyof typeof landingImages];
    /** Surnames the comp sets a size up. */
    largeSurname?: boolean;
}

const TEAM: Member[] = [
    {
        id: "maria-r",
        first: "Мария",
        last: "Румянцева",
        photo: landingImages.mariaR,
        largeSurname: true,
    },
    { id: "gleb", first: "Глеб", last: "Смольянинов", photo: landingImages.gleb },
    {
        id: "maria-t",
        first: "Мария",
        last: "Тихачева",
        photo: landingImages.mariaT,
        largeSurname: true,
    },
    { id: "sergey", first: "Сергей", last: "Кудашев", photo: landingImages.sergey },
];

/** Screen five: the four people behind StilFanya. */
const Team: React.FC = () => (
    <section aria-labelledby="team-title" className={styles.team} id="about">
        <div className={styles.slide}>
            <ul className={styles.members}>
                {TEAM.map((member) => (
                    <li className={`${styles.member} ${styles[member.id]}`} key={member.id}>
                        <span className={styles.photo}>
                            <Image
                                alt=""
                                className={styles.photoImage}
                                height={member.photo.height}
                                sizes="(min-width: 1180px) 19vw, 40vw"
                                src={member.photo.src}
                                width={member.photo.width}
                            />
                        </span>
                        <Lettering
                            as="p"
                            className={`${styles.name} ${member.largeSurname ? styles.largeSurname : ""}`}
                            text={`${member.first} ${member.last}`}
                        >
                            <Line>
                                <Big className={styles.initial}>{member.first[0]}</Big>
                                {member.first.slice(1)}
                            </Line>
                            <Line className={styles.surname}>
                                <Big className={styles.initial}>{member.last[0]}</Big>
                                {member.last.slice(1)}
                            </Line>
                        </Lettering>
                    </li>
                ))}
            </ul>

            <TeamArrow className={styles.arrow} />

            <div className={styles.story}>
                <Lettering as="h2" className={styles.title} id="team-title" text="Это мы">
                    <Line>
                        <Big>Э</Big>то мы
                    </Line>
                </Lettering>
                {/* The comp's line breaks; on a phone the lines run on as one paragraph. */}
                <Lettering
                    as="p"
                    className={styles.paragraph}
                    text="Молодая команда, которая, как и вы, тоже переезжала, делала ремонт и выдавала максимум со съёмных квартир."
                >
                    <Line>
                        <Big>М</Big>олодая
                    </Line>{" "}
                    <Line>команда,</Line> <Line>которая, как и вы,</Line>{" "}
                    <Line>тоже переезжала,</Line> <Line>делала ремонт и</Line>{" "}
                    <Line>выдавала максимум</Line> <Line>со съёмных квартир.</Line>
                </Lettering>
                <Lettering
                    as="p"
                    className={styles.paragraph}
                    text="Мы дизайнеры и программисты нового поколения и знаем, что делать!"
                >
                    <Line>
                        <Big>М</Big>ы дизайнеры и
                    </Line>{" "}
                    <Line>программисты нового</Line> <Line>поколения и знаем,</Line>{" "}
                    <Line>что делать!</Line>
                </Lettering>
            </div>
        </div>
    </section>
);

export default Team;
