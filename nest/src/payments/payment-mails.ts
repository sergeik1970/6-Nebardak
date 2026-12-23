import {
    MailMessage,
    escapeHtml,
    layout,
} from "../services/MailService/mail-templates";
import { PriceSegment } from "../entities/DesignerRequest/designer-request.entity";
import { CONTACT_EMAIL } from "../legal/contact";

const PRICE_SEGMENT_LABELS: Record<PriceSegment, string> = {
    economy: "эконом",
    middle: "средний",
    premium: "премиум",
};

/** «10 января 2027» in Moscow time: the «г.» would double the full stop. */
export function formatRussianDate(date: Date): string {
    return date
        .toLocaleDateString("ru-RU", {
            timeZone: "Europe/Moscow",
            day: "numeric",
            month: "long",
            year: "numeric",
        })
        .replace(/\s*г\.$/, "");
}

/** A letter to the team: a title and a list of facts, no buttons. */
function teamLetter(
    to: string,
    subject: string,
    rows: Array<[string, string | null | undefined]>,
): MailMessage {
    const filled = rows.filter((row): row is [string, string] =>
        Boolean(row[1]),
    );
    const text = [
        subject,
        "",
        ...filled.map(([label, value]) => `${label}: ${value}`),
    ].join("\n");
    const html = `<!doctype html>
<html lang="ru">
<body style="margin:0;padding:24px;background:#f4efe5;font-family:Arial,sans-serif;color:#302a24">
<div style="max-width:560px;margin:0 auto;padding:32px;background:#fffdf8;border:1px solid #d7cbbb">
<p style="margin:0 0 16px;font-size:18px;font-weight:bold">${escapeHtml(subject)}</p>
${filled
    .map(
        ([label, value]) =>
            `<p style="margin:0 0 8px;font-size:14px;line-height:1.5"><b>${escapeHtml(label)}:</b> ${escapeHtml(value).replace(/\n/g, "<br>")}</p>`,
    )
    .join("\n")}
</div>
</body>
</html>`;
    return { to, subject, text, html };
}

/** Orders made with Robokassa's test method: no money, no work to do. */
const testMark = (isTest: boolean): string => (isTest ? "[ТЕСТ] " : "");

export function designerOrderTeamEmail(input: {
    to: string;
    invId: string;
    amountRub: number;
    clientEmail: string;
    projectId: string | null;
    isTest: boolean;
    /** The client was given a prepayment receipt: a second one is due. */
    needsFinalReceipt: boolean;
}): MailMessage {
    return teamLetter(
        input.to,
        `${testMark(input.isTest)}Новый заказ доработки (${input.amountRub} ₽) №${input.invId}`,
        [
            ["Заказ", `№${input.invId}`],
            ["Почта клиента", input.clientEmail],
            ["Проект", input.projectId],
            [
                "Дальше",
                `Анкета придёт отдельным письмом. План комнаты клиент пришлёт на ${CONTACT_EMAIL} и укажет номер заказа ${input.invId}.`,
            ],
            [
                "Когда передадите результат",
                input.needsFinalReceipt
                    ? `Сразу выполните на сервере сайта: cd /root/6-Nebardak && sudo bash infra/orders.sh done ${input.invId}. Клиенту уйдёт второй чек, на полный расчёт.`
                    : null,
            ],
        ],
    );
}

export function designerRequestTeamEmail(input: {
    to: string;
    invId: string;
    clientEmail: string;
    priceSegment: PriceSegment;
    contactName: string;
    contact: string;
    contactTime: string | null;
    comment: string | null;
    projectId: string | null;
    isTest: boolean;
}): MailMessage {
    return teamLetter(
        input.to,
        `${testMark(input.isTest)}Анкета к заказу доработки №${input.invId}`,
        [
            ["Заказ", `№${input.invId}`],
            ["Ценовой сегмент", PRICE_SEGMENT_LABELS[input.priceSegment]],
            ["Имя", input.contactName],
            ["Телефон или Telegram", input.contact],
            ["Удобное время", input.contactTime],
            ["Комментарий", input.comment],
            ["Проект", input.projectId],
            ["Почта клиента", input.clientEmail],
        ],
    );
}

/**
 * Two things are needed from the client: the brief and a plan of the room.
 * Any drawing with sizes will do: a buyer without a subscription has only the
 * sample room on the site, and the specialist cannot open anybody's plan there.
 */
export function designerOrderClientEmail(input: {
    to: string;
    name: string;
    invId: string;
    /** The receipt is for a prepayment; another follows the finished work. */
    prepaid: boolean;
    link: string;
}): MailMessage {
    return layout({
        to: input.to,
        name: input.name,
        subject: `Оплата заказа №${input.invId} получена`,
        lead: `Спасибо! Оплата доработки плана профессионалом получена. Осталось два шага. Первый: заполните анкету — расскажите о бюджете и о том, как с вами связаться. Второй: пришлите план вашей комнаты с размерами: чертёж, скан или фото рисунка от руки. Если комната уже построена в планировщике, на вкладке «Итог» нажмите «Скачать PDF». Файл отправьте на ${CONTACT_EMAIL} и укажите номер заказа ${input.invId}.`,
        action: "Заполнить анкету",
        link: input.link,
        notes: [
            input.prepaid
                ? "Чек на предоплату придёт отдельным письмом. Второй чек, на полный расчёт, пришлём, когда передадим вам результат."
                : "Чек придёт отдельным письмом.",
            "Если анкета уже заполнена, второй раз заполнять её не нужно.",
        ],
    });
}

export function subscriptionPaidEmail(input: {
    to: string;
    name: string;
    activeUntil: Date;
    autoRenew: boolean;
    link: string;
}): MailMessage {
    const until = formatRussianDate(input.activeUntil);
    return layout({
        to: input.to,
        name: input.name,
        subject: "Подписка «Своя комната» оплачена",
        lead: `Подписка «Своя комната» активна до ${until}. Можно рисовать свою комнату: стены, двери, окна и размеры.`,
        action: "Открыть планировщик",
        link: input.link,
        notes: [
            input.autoRenew
                ? "Подписка продлится автоматически. Отключить автопродление можно в личном кабинете — доступ сохранится до конца оплаченного срока."
                : "Подписка не продлевается сама: за три дня до окончания мы напомним о ней письмом.",
            "Чек придёт отдельным письмом.",
        ],
    });
}

export function subscriptionReminderEmail(input: {
    to: string;
    name: string;
    activeUntil: Date;
    link: string;
}): MailMessage {
    return layout({
        to: input.to,
        name: input.name,
        subject: "Подписка «Своя комната» скоро закончится",
        lead: `Подписка «Своя комната» действует до ${formatRussianDate(input.activeUntil)}. Чтобы и дальше менять стены своей комнаты, продлите её.`,
        action: "Продлить подписку",
        link: input.link,
        notes: [
            "Без подписки ваша комната и мебель сохранятся, но стены, двери и окна нельзя будет менять.",
        ],
    });
}

export function renewalFailedEmail(input: {
    to: string;
    name: string;
    activeUntil: Date;
    link: string;
}): MailMessage {
    return layout({
        to: input.to,
        name: input.name,
        subject: "Не удалось продлить подписку «Своя комната»",
        lead: `Три дня подряд не удалось списать оплату за подписку «Своя комната», поэтому автопродление отключено. Подписка действовала до ${formatRussianDate(input.activeUntil)}.`,
        action: "Оформить подписку снова",
        link: input.link,
        notes: [
            "Проверьте, что карта действует и на ней достаточно средств, и оформите подписку заново.",
            "Ваша комната и мебель сохранились.",
        ],
    });
}
