import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CONTACT_EMAIL } from "../legal/contact";
import {
    designerOrderClientEmail,
    designerOrderTeamEmail,
    designerRequestTeamEmail,
    formatRussianDate,
    renewalFailedEmail,
    subscriptionPaidEmail,
    subscriptionReminderEmail,
} from "./payment-mails";

const client = {
    to: "maria@example.com",
    name: "Мария",
    link: "https://stilfanya.example/planner",
};
const activeUntil = new Date("2027-01-09T22:30:00.000Z");
const clientOrder = designerOrderClientEmail({ ...client, invId: "1005" });
const paidMonth = subscriptionPaidEmail({
    ...client,
    activeUntil,
    autoRenew: false,
});
const teamOrder = designerOrderTeamEmail({
    to: "team@example.com",
    invId: "1005",
    amountRub: 3000,
    clientEmail: "maria@example.com",
    projectId: null,
    isTest: false,
});
const letters = [
    clientOrder,
    paidMonth,
    subscriptionPaidEmail({ ...client, activeUntil, autoRenew: true }),
    subscriptionReminderEmail({ ...client, activeUntil }),
    renewalFailedEmail({ ...client, activeUntil }),
    teamOrder,
    designerRequestTeamEmail({
        to: "team@example.com",
        invId: "1005",
        clientEmail: "maria@example.com",
        priceSegment: "middle",
        contactName: "Мария",
        contact: "@maria",
        contactTime: null,
        comment: null,
        projectId: null,
        isTest: false,
    }),
];

describe("payment letters", () => {
    it("name the same contact address as the site", () => {
        const operator = readFileSync(
            join(__dirname, "../../../next/src/shared/legal/operator.ts"),
            "utf8",
        );

        expect(/\bemail: "([^"]+)"/.exec(operator)?.[1]).toBe(CONTACT_EMAIL);
    });

    it("ask the refinement client for the brief and any plan with sizes", () => {
        for (const body of [clientOrder.text, clientOrder.html]) {
            // A buyer without a subscription has no own room on the site.
            expect(body).toContain("план вашей комнаты с размерами");
            expect(body).toContain("чертёж, скан или фото рисунка от руки");
            expect(body).toContain("Если комната уже построена в планировщике");
            expect(body).toContain("«Скачать PDF»");
            expect(body).toContain(
                `на ${CONTACT_EMAIL} и укажите номер заказа 1005.`,
            );
            // A filled form is only half of what the specialist needs.
            expect(body).not.toContain("ничего делать не нужно");
        }
    });

    it("tell the team where the brief and the plan will come", () => {
        for (const body of [teamOrder.text, teamOrder.html]) {
            expect(body).toContain("Анкета придёт отдельным письмом");
            expect(body).toContain(`на ${CONTACT_EMAIL}`);
            expect(body).toContain("номер заказа 1005");
        }
    });

    it("promise a receipt without saying who sends it", () => {
        for (const letter of [clientOrder, paidMonth]) {
            expect(letter.text).toContain("Чек придёт отдельным письмом.");
        }
        for (const letter of letters) {
            expect(letter.text).not.toContain("Робокасс");
        }
    });

    it("write dates without a doubled full stop", () => {
        expect(formatRussianDate(activeUntil)).toBe("10 января 2027");
        expect(paidMonth.text).toContain("активна до 10 января 2027. Можно");
        for (const letter of letters) {
            for (const text of [letter.subject, letter.text, letter.html]) {
                expect(text).not.toContain("г..");
                expect(text).not.toContain("..");
            }
        }
    });
});
