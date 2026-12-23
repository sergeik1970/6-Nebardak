/**
 * Operator details required by 152-ФЗ on the privacy and consent pages.
 * Values in square brackets are placeholders: fill them and have a lawyer
 * review the texts. The offline duties that go with them (notice to
 * Roskomnadzor, internal acts) are listed in docs/legal-compliance.md.
 */
export const LEGAL_OPERATOR = {
    name: "ООО «НПП ЮВЕЛИРСОФТ»",
    registration: "ИНН 4401040304, ОГРН 1034408638142",
    address:
        "156011, Костромская область, г. Кострома, ул. Суслова, д. 2а; для писем: 156000, г. Кострома, а/я 20",
    responsible: "Румянцев Дмитрий Сергеевич, генеральный директор",
    email: "contact@stylefinder.online",
    hosting: "ООО «Виртуальные инфраструктуры» (облачный хостинг «Облакотека», серверы в России)",
    mailProvider: "ООО «Регистратор доменных имён РЕГ.РУ» (почтовый хостинг Reg.ru)",
    backupStorage: "ООО «Регистратор доменных имён РЕГ.РУ» (облачное хранилище Reg.ru S3, Москва)",
    backupRetention: "30 дней",
} as const;

export const hasLegalPlaceholders = (): boolean =>
    Object.values(LEGAL_OPERATOR).some((value) => value.startsWith("["));
