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

/** Screen five: the four people behind StyleFinder. */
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
                                <Big>{member.first[0]}</Big>
                                {member.first.slice(1)}
                            </Line>
                            <Line className={styles.surname}>
                                <Big>{member.last[0]}</Big>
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
                <Lettering
                    as="p"
                    className={styles.paragraph}
                    text="Молодая команда, которая, как и вы, тоже переезжала, делала ремонт и выдавала максимум со съёмных квартир."
                >
                    <Big>М</Big>олодая команда, которая, как и вы, тоже переезжала, делала ремонт и
                    выдавала максимум со съёмных квартир.
                </Lettering>
                <Lettering
                    as="p"
                    className={styles.paragraph}
                    text="Мы дизайнеры и программисты нового поколения и знаем, что делать!"
                >
                    <Big>М</Big>ы дизайнеры и программисты нового поколения и знаем, что делать!
                </Lettering>
            </div>
        </div>
    </section>
);

export default Team;
