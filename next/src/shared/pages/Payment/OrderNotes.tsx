import React from "react";
import { LEGAL_OPERATOR } from "@/shared/legal/operator";
import authStyles from "../Auth/auth-page.module.scss";
import styles from "./payment.module.scss";

const ContactMail: React.FC = () => (
    <a className={styles.mail} href={`mailto:${LEGAL_OPERATOR.email}`}>
        {LEGAL_OPERATOR.email}
    </a>
);

export interface OrderNoteProps {
    invId: number | null;
}

/**
 * Shown while nobody knows yet whether the order is paid: Robokassa may
 * confirm it later, and a second payment would then have to be returned.
 */
export const DoNotPayAgain: React.FC<OrderNoteProps> = ({ invId }) => (
    <p className={authStyles.text}>
        <strong>Не платите ещё раз: деньги не пропадут.</strong> Если в течение часа доступ не
        откроется или заказ не подтвердится, напишите на <ContactMail />
        {invId !== null ? ` и укажите номер заказа ${invId}` : ""}.
    </p>
);

/**
 * The specialist cannot open a client's plan on the site, and without a
 * subscription the client has no room of their own there: any drawing will do.
 */
export const SendPlanFile: React.FC<{ invId: number }> = ({ invId }) => (
    <p className={authStyles.text}>
        <strong>Пришлите план вашей комнаты с размерами:</strong> чертёж, скан или фото рисунка от
        руки. Если комната уже построена в планировщике, на вкладке «Итог» нажмите «Скачать PDF».
        Файл отправьте на <ContactMail /> и укажите номер заказа {invId}.
    </p>
);
